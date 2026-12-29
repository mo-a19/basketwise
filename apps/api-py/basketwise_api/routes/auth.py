from fastapi import APIRouter, Response

from ..auth import SESSION
from ..db import Row, assign
from ..env import Env
from ..errors import ApiError
from ..validate import Email, Fields, Items, Text
from ..web import SESSION_COOKIE, Call, Json, Public, SignedIn, nothing

MINUTE, HOUR = 60, 3600

password = Text(min=(10, "Use at least 10 characters"), max=200)
existing_password = Text(min=(1, "Enter your password"), max=200)
token = Text(min=1, max=200)


def name() -> Text:
    return Text(trim=True, min=(1, "Enter your name"), max=80)


REGISTER = Fields(email=Email(), name=name(), password=password)
LOGIN = Fields(email=Email(), password=existing_password)
EMAIL = Fields(email=Email())
TOKEN = Fields(token=token)
RESET = Fields(token=token, password=password)
PROFILE = Fields(name=name().optional(), loyaltyStoreIds=Items(Text(max=40), max=20).optional())
CHANGE_PASSWORD = Fields(currentPassword=existing_password, newPassword=password)
DELETE = Fields(password=existing_password)

router = APIRouter(prefix="/auth")


def public_user(user: Row) -> Row:
    return {k: user[k] for k in ("id", "email", "name", "role", "loyaltyStoreIds")}


def _cookie(env: Env) -> dict:
    return {"path": "/", "httponly": True, "samesite": "lax", "secure": env.WEB_ORIGIN.startswith("https://")}


def _limit_mail(call: Call, address: str) -> None:
    call.limit(f"mail-ip:{call.ip}", 20, HOUR)
    call.limit(f"mail:{address}", 5, HOUR)


@router.post("/register")
def register(call: Public) -> Response:
    body = call.body(REGISTER)
    call.limit(f"register:{call.ip}", 10, HOUR)
    call.services.auth.register(**body)
    # The same words for a new and a registered address, so nobody can find out who has an account.
    if call.services.env.SKIP_EMAIL_CONFIRMATION:
        return Json({"message": "You can sign in now. If you already had an account, its password has not changed."}, 202)
    return Json({"message": "Check your email to finish setting up your account."}, 202)


@router.post("/resend-verification")
def resend_verification(call: Public) -> Response:
    body = call.body(EMAIL)
    _limit_mail(call, body["email"])
    call.services.auth.resend_verification(body["email"])
    return Json({"message": "If that address needs confirming, we have sent a new link."}, 202)


@router.post("/verify-email")
def verify_email(call: Public) -> Response:
    call.services.auth.verify_email(call.body(TOKEN)["token"])
    return Json({"message": "Your email address is confirmed. You can sign in now."})


@router.post("/login")
def login(call: Public) -> Response:
    body = call.body(LOGIN)
    call.limit(f"login-ip:{call.ip}", 30, 15 * MINUTE)
    call.limit(f"login:{body['email']}", 10, 15 * MINUTE)
    user, session = call.services.auth.login(**body)
    response = Json({"user": public_user(user)})
    response.set_cookie(SESSION_COOKIE, session, max_age=int(SESSION.total_seconds()), **_cookie(call.services.env))
    return response


@router.post("/logout")
def logout(call: Public) -> Response:
    if call.session_token:
        call.services.auth.logout(call.session_token)
    response = nothing()
    response.delete_cookie(SESSION_COOKIE, **_cookie(call.services.env))
    return response


@router.post("/forgot-password")
def forgot_password(call: Public) -> Response:
    body = call.body(EMAIL)
    _limit_mail(call, body["email"])
    if call.services.env.SKIP_EMAIL_CONFIRMATION:
        return Json({"message": "This demo does not send email, so passwords cannot be reset here. You can create a new account instead."}, 202)
    call.services.auth.forgot_password(body["email"])
    return Json({"message": "If there is an account for that address, we have sent a reset link."}, 202)


@router.post("/reset-password")
def reset_password(call: Public) -> Response:
    body = call.body(RESET)
    call.limit(f"reset:{call.ip}", 20, HOUR)
    call.services.auth.reset_password(**body)
    return Json({"message": "Your password has been changed. Sign in with the new one."})


@router.get("/me")
def me(call: Public) -> Response:
    """Returns null when signed out, so the site can ask without causing an error."""
    return Json({"user": public_user(call.visitor) if call.visitor else None})


@router.patch("/me")
def update_me(call: SignedIn) -> Response:
    body, db = call.body(PROFILE), call.services.db
    ids = list(dict.fromkeys(body.get("loyaltyStoreIds", [])))
    if ids and db.value("select count(*) from supermarkets where id = any(:ids::text[])", ids=ids) != len(ids):
        raise ApiError(400, "invalid_input", "Unknown supermarket")
    values = {**({"name": body["name"]} if "name" in body else {}), **({"loyalty_store_ids": ids} if "loyaltyStoreIds" in body else {})}
    if not values:
        return Json({"user": public_user(call.user)})
    return Json({"user": public_user(db.one(f"update users set {assign(values)} where id = :id returning *", id=call.user["id"], **values))})


@router.post("/change-password")
def change_password(call: SignedIn) -> Response:
    body = call.body(CHANGE_PASSWORD)
    call.limit(f"password:{call.user['id']}", 10, 15 * MINUTE)
    call.services.auth.change_password(call.user, body["currentPassword"], body["newPassword"], call.session_token)
    return nothing()


@router.delete("/me")
def delete_me(call: SignedIn) -> Response:
    body = call.body(DELETE)
    call.limit(f"password:{call.user['id']}", 10, 15 * MINUTE)
    call.services.auth.delete_account(call.user, body["password"])
    response = nothing()
    response.delete_cookie(SESSION_COOKIE, **_cookie(call.services.env))
    return response


@router.post("/extension-code")
def extension_code(call: SignedIn) -> Response:
    return Json({"code": call.services.auth.pairing_code(call.user), "expiresInMinutes": 10}, 201)
