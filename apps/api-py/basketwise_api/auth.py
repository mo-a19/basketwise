"""Accounts, sessions and single-use links."""
import re
from datetime import timedelta

from .crypto import DUMMY_HASH, hash_password, hash_token, new_pairing_code, new_token, verify_password
from .db import Database, Row
from .env import Env
from .errors import ApiError
from .js import SPACES, now
from .mailer import Mailer

SESSION = timedelta(days=30)


class AuthService:
    def __init__(self, db: Database, env: Env, mailer: Mailer):
        self._db, self._env, self._mailer = db, env, mailer

    def register(self, email: str, name: str, password: str) -> None:
        """Behaves the same whether or not the address is already registered."""
        created = self._db.one(
            "insert into users (email, name, password_hash) values (:email, :name, :hash) on conflict do nothing returning *",
            email=email, name=name, hash=hash_password(password),
        )
        if self._env.SKIP_EMAIL_CONFIRMATION:
            return
        user = created or self._by_email(email)
        if user and not user["emailVerifiedAt"]:
            return self._send_verification(user)
        site = self._env.WEB_ORIGIN
        self._mailer.send(
            email, "You already have a Basketwise account",
            "Someone tried to register with this address, which already has an account.\n\n"
            f"Sign in: {site}/login\nForgotten your password? {site}/forgot-password",
        )

    def resend_verification(self, email: str) -> None:
        user = self._by_email(email)
        if user and not user["emailVerifiedAt"]:
            self._send_verification(user)

    def verify_email(self, token: str) -> None:
        user_id = self._consume(token, "verify_email")
        email = self._db.value("update users set email_verified_at = :now where id = :id returning email", now=now(), id=user_id)
        if email in self._env.ADMIN_EMAILS:
            self._db.run("update users set role = 'admin' where id = :id", id=user_id)

    def login(self, email: str, password: str) -> tuple[Row, str]:
        user = self._by_email(email)
        ok = verify_password(password, user["passwordHash"] if user else DUMMY_HASH)
        if not user or not ok:
            raise ApiError(401, "bad_credentials", "Email or password is incorrect")
        if not user["emailVerifiedAt"] and not self._env.SKIP_EMAIL_CONFIRMATION:
            raise ApiError(403, "unverified", "Confirm your email address first. Check your inbox for the link.")
        self._db.run("delete from sessions where expires_at < :now", now=now())
        token = new_token()
        self._db.run(
            "insert into sessions (token_hash, user_id, expires_at) values (:hash, :user, :expires)",
            hash=hash_token(token), user=user["id"], expires=now() + SESSION,
        )
        return user, token

    def logout(self, token: str) -> None:
        self._db.run("delete from sessions where token_hash = :hash", hash=hash_token(token))

    def forgot_password(self, email: str) -> None:
        user = self._by_email(email)
        if not user:
            return
        token = self._issue(user["id"], "reset_password", timedelta(hours=1))
        self._mailer.send(
            user["email"], "Reset your Basketwise password",
            f"Choose a new password here. The link works for one hour.\n\n{self._env.WEB_ORIGIN}/reset-password?token={token}\n\n"
            "If you did not ask for this, you can ignore this email.",
        )

    def reset_password(self, token: str, password: str) -> None:
        """Signs out every device, because the old password may have been stolen."""
        user_id = self._consume(token, "reset_password")
        self._db.run("update users set password_hash = :hash where id = :id", hash=hash_password(password), id=user_id)
        self._revoke_all(user_id)

    def change_password(self, user: Row, current: str, new: str, keep_token: str) -> None:
        if not verify_password(current, user["passwordHash"]):
            raise ApiError(400, "bad_credentials", "Current password is incorrect")
        self._db.run("update users set password_hash = :hash where id = :id", hash=hash_password(new), id=user["id"])
        self._revoke_all(user["id"], hash_token(keep_token))

    def delete_account(self, user: Row, password: str) -> None:
        if not verify_password(password, user["passwordHash"]):
            raise ApiError(400, "bad_credentials", "Password is incorrect")
        self._db.run("delete from users where id = :id", id=user["id"])

    def pairing_code(self, user: Row) -> str:
        return self._issue(user["id"], "pair_extension", timedelta(minutes=10), new_pairing_code())

    def pair_extension(self, code: str) -> str:
        user_id = self._consume(re.sub(f"[{SPACES}-]", "", code.upper()), "pair_extension")
        token = new_token()
        self._db.run(
            "insert into extension_sessions (token_hash, user_id, expires_at) values (:hash, :user, :expires)",
            hash=hash_token(token), user=user_id, expires=now() + SESSION,
        )
        return token

    def unpair(self, token_hash: str) -> None:
        self._db.run("delete from extension_sessions where token_hash = :hash", hash=token_hash)

    def _by_email(self, email: str) -> Row | None:
        return self._db.one("select * from users where email = :email", email=email)

    def _send_verification(self, user: Row) -> None:
        token = self._issue(user["id"], "verify_email", timedelta(hours=24))
        self._mailer.send(
            user["email"], "Confirm your Basketwise email address",
            f"Hello {user['name']},\n\nConfirm your address to finish setting up your account. The link works for 24 hours.\n\n"
            f"{self._env.WEB_ORIGIN}/verify-email?token={token}",
        )

    def _issue(self, user_id: str, kind: str, lasts: timedelta, token: str | None = None) -> str:
        """Issuing a new token cancels earlier ones of the same kind."""
        token = token or new_token()
        self._db.run("delete from auth_tokens where user_id = :user and kind = :kind", user=user_id, kind=kind)
        self._db.run(
            "insert into auth_tokens (token_hash, user_id, kind, expires_at) values (:hash, :user, :kind, :expires)",
            hash=hash_token(token), user=user_id, kind=kind, expires=now() + lasts,
        )
        return token

    def _consume(self, token: str, kind: str) -> str:
        """Deleting in one statement means a token can only ever be used once."""
        user_id = self._db.value(
            "delete from auth_tokens where token_hash = :hash and kind = :kind and expires_at > :now returning user_id",
            hash=hash_token(token), kind=kind, now=now(),
        )
        if not user_id:
            message = "That code is wrong or has expired" if kind == "pair_extension" else "This link is invalid or has expired"
            raise ApiError(400, "bad_token", message)
        return user_id

    def _revoke_all(self, user_id: str, except_hash: str = "") -> None:
        self._db.run("delete from sessions where user_id = :user and token_hash <> :keep", user=user_id, keep=except_hash)
        self._db.run("delete from extension_sessions where user_id = :user", user=user_id)
