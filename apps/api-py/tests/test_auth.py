"""Moved from apps/api/test/auth.test.ts."""
import pytest
from helpers import PASSWORD

from basketwise_api.crypto import hash_password, verify_password
from basketwise_api.env import load_env


@pytest.fixture(scope="module")
def api(start_shared):
    return start_shared()


def login(api, email, password=PASSWORD, headers=None):
    c = api.client()
    return c.post("/auth/login", {"email": email, "password": password}, headers)


def test_needs_a_confirmed_email_before_signing_in(api):
    c = api.client()
    assert c.post("/auth/register", {"email": "New@Example.com ", "name": "New", "password": PASSWORD}).status == 202
    assert login(api, "new@example.com").code == "unverified"
    token = api.link_token("new@example.com")
    assert c.post("/auth/verify-email", {"token": token}).status == 200
    assert c.post("/auth/verify-email", {"token": token}).status == 400
    done = c.post("/auth/login", {"email": "new@example.com", "password": PASSWORD})
    assert done.status == 200
    cookie = done.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "path=/" in cookie and "max-age=2592000" in cookie
    assert "secure" not in cookie
    assert "scrypt" not in str(done.body)
    assert c.get("/auth/me").body["user"]["email"] == "new@example.com"


def test_answers_the_same_for_a_new_and_a_registered_address(api):
    api.sign_up("taken@example.com")
    a, b = (api.client().post("/auth/register", {"email": e, "name": "X", "password": PASSWORD}) for e in ("taken@example.com", "fresh@example.com"))
    assert (a.status, a.body) == (b.status, b.body)
    # Registering again must not change the existing password.
    api.client().post("/auth/register", {"email": "taken@example.com", "name": "X", "password": "attacker password"})
    assert login(api, "taken@example.com", "attacker password").status == 401


def test_rejects_weak_input_with_a_readable_message(api):
    r = api.client().post("/auth/register", {"email": "nope", "name": "", "password": "short"})
    assert r.status == 400
    assert [(d["field"], d["message"]) for d in r.body["error"]["details"]] == [
        ("email", "Enter a valid email address"), ("name", "Enter your name"), ("password", "Use at least 10 characters"),
    ]


def test_resets_a_password_once_and_signs_out_other_devices(api):
    c = api.sign_up("reset@example.com")
    api.client().post("/auth/forgot-password", {"email": "reset@example.com"})
    token = api.link_token("reset@example.com")
    assert api.client().post("/auth/reset-password", {"token": token, "password": "a brand new password"}).status == 200
    assert api.client().post("/auth/reset-password", {"token": token, "password": "another password!"}).status == 400
    assert c.get("/auth/me").body["user"] is None
    assert login(api, "reset@example.com").status == 401
    assert login(api, "reset@example.com", "a brand new password").status == 200


def test_does_not_reveal_whether_an_address_exists_when_resetting(api):
    before = len(api.mails)
    assert api.client().post("/auth/forgot-password", {"email": "nobody@example.com"}).status == 202
    assert len(api.mails) == before


def test_changes_password_keeps_this_device_and_signs_out(api):
    c = api.sign_up("change@example.com")
    assert c.post("/auth/change-password", {"currentPassword": "wrong", "newPassword": "the next password"}).status == 400
    assert c.post("/auth/change-password", {"currentPassword": PASSWORD, "newPassword": "the next password"}).status == 204
    assert c.get("/auth/me").body["user"] is not None
    c.post("/auth/logout")
    assert c.get("/auth/me").body["user"] is None


def test_saves_the_profile_and_deletes_the_account(api):
    c = api.sign_up("profile@example.com")
    user = c.patch("/auth/me", {"name": "Sam", "loyaltyStoreIds": ["tesco"]}).body["user"]
    assert (user["name"], user["loyaltyStoreIds"]) == ("Sam", ["tesco"])
    assert c.patch("/auth/me", {"loyaltyStoreIds": []}).body["user"]["loyaltyStoreIds"] == []
    assert c.patch("/auth/me", {"loyaltyStoreIds": ["nowhere"]}).status == 400
    assert c.delete("/auth/me", {"password": "wrong"}).status == 400
    assert c.delete("/auth/me", {"password": PASSWORD}).status == 204
    assert login(api, "profile@example.com").status == 401


def test_blocks_requests_from_other_sites(api):
    c = api.sign_up("csrf@example.com")
    evil = {"origin": "https://evil.example"}
    assert c.post("/lists", {"name": "x"}, evil).code == "bad_origin"
    assert c.post("/lists", {"name": "x"}, {"origin": None}).code == "bad_origin"
    assert login(api, "csrf@example.com", headers=evil).status == 403


def test_limits_repeated_sign_in_attempts(start_api):
    api = start_api()
    api.sign_up("brute@example.com")
    assert [login(api, "brute@example.com", f"guess {i}").status for i in range(11)][-1] == 429


def test_keeps_shoppers_out_of_the_admin_area(start_api):
    api = start_api()
    assert api.client().get("/admin/overview").status == 401
    assert api.sign_up("shopper@example.com").get("/admin/overview").status == 403
    assert api.sign_up("admin@example.com").get("/admin/overview").status == 200


def test_private_demo_lets_a_new_account_in_and_gives_nobody_extra_rights(start_api):
    demo = start_api(SKIP_EMAIL_CONFIRMATION="true")
    c = demo.client()
    first = c.post("/auth/register", {"email": "visitor@example.com", "name": "Visitor", "password": PASSWORD})
    assert first.status == 202 and "sign in now" in first.body["message"]
    assert c.post("/auth/login", {"email": "visitor@example.com", "password": PASSWORD}).status == 200
    assert c.get("/lists").status == 200

    # Registering again says the same and must not change the password.
    again = demo.client().post("/auth/register", {"email": "visitor@example.com", "name": "X", "password": "attacker password"})
    assert again.body == first.body
    assert login(demo, "visitor@example.com", "attacker password").status == 401

    # Admin rights still need a confirmed address.
    admin = demo.client()
    admin.post("/auth/register", {"email": "admin@example.com", "name": "Not the admin", "password": PASSWORD})
    assert admin.post("/auth/login", {"email": "admin@example.com", "password": PASSWORD}).status == 200
    assert admin.get("/admin/overview").status == 403
    assert "does not send email" in c.post("/auth/forgot-password", {"email": "visitor@example.com"}).body["message"]


def test_reads_password_hashes_made_by_the_old_api():
    # Made by apps/api/src/auth/crypto.ts. The é was typed as two characters there.
    old = "scrypt$65536$8$1$obsobxIbnC/m9w5/eLzlBw==$ePbCXrhiKoT5f4vUrqpjpY+bAvNdZ3tat0ftTBftbQM="
    assert verify_password("caf\u00e9 horse battery", old)
    assert not verify_password("cafe horse battery", old)
    assert hash_password("x" * 10).split("$")[:4] == old.split("$")[:4]


SECRET = "s" * 32
LIVE = {
    "NODE_ENV": "production", "DATABASE_URL": "postgres://x", "CATALOGUE_SOURCE": "feed", "FEED_LICENCE_CONFIRMED": "true",
    "SMTP_URL": "smtp://x", "WEB_ORIGIN": "https://example.com",
}
DEMO = {"DEMO_MODE": "true", "DEMO_PASSWORD": "p" * 12, "DATABASE_URL": "postgres://x", "API_SHARED_SECRET": SECRET}


def test_accepts_complete_settings():
    assert load_env(LIVE).NODE_ENV == "production"
    demo = load_env(DEMO)
    assert demo.SKIP_EMAIL_CONFIRMATION and demo.CATALOGUE_SOURCE == "demo"


@pytest.mark.parametrize("settings,problem", [
    ({**LIVE, "CATALOGUE_SOURCE": "demo"}, "invented"),
    ({**LIVE, "SKIP_EMAIL_CONFIRMATION": "true"}, "confirmed"),
    ({**LIVE, "FEED_LICENCE_CONFIRMED": ""}, "licence"),
    ({**LIVE, "WEB_ORIGIN": "http://example.com"}, "https"),
    ({**LIVE, "DEMO_MODE": "true", "DEMO_PASSWORD": "p" * 12}, "DEMO_MODE"),
    ({**DEMO, "API_SHARED_SECRET": ""}, "API_SHARED_SECRET"),
    ({**DEMO, "API_SHARED_SECRET": "short"}, "32 characters"),
    ({**DEMO, "DEMO_PASSWORD": ""}, "DEMO_PASSWORD"),
])
def test_refuses_unsafe_settings(settings, problem):
    with pytest.raises(ValueError, match=problem):
        load_env(settings)


def test_never_repeats_a_bad_value():
    with pytest.raises(ValueError) as err:
        load_env({"PORT": "my-secret-value"})
    assert "my-secret-value" not in str(err.value)
