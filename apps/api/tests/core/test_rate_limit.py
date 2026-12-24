"""Which address a per-IP limit counts against."""

import hashlib
import hmac

from fastapi.testclient import TestClient
from pydantic import SecretStr

from myetal_api.core.config import settings

SECRET = "a-shared-secret-that-is-32-chars-long"
# Also asserted in apps/web/src/lib/client-ip.test.ts. The two must agree.
SIGNED = {
    "X-Client-IP": "203.0.113.7",
    "X-Client-IP-Signature": "4f3246a8f6056f80cc24dd3a42b950fe30d45df8be4cd77e3b1b7b3527c863af",
}


def _attempts_until_limited(client: TestClient, headers: dict) -> int:
    for n in range(20):
        r = client.post("/shares/nope/report", json={"reason": "spam"}, headers=headers)
        if r.status_code == 429:
            return n
    return 20


def test_web_visitors_do_not_share_one_limit(api_client, monkeypatch) -> None:
    monkeypatch.setattr(settings, "better_auth_secret", SecretStr(SECRET))
    vercel = {"X-Real-IP": "198.51.100.1"}

    assert _attempts_until_limited(api_client, vercel) == 3
    assert _attempts_until_limited(api_client, vercel | SIGNED) == 3


def test_unsigned_client_ip_is_ignored(api_client, monkeypatch) -> None:
    monkeypatch.setattr(settings, "better_auth_secret", SecretStr(SECRET))
    real = {"X-Real-IP": "198.51.100.1"}
    assert _attempts_until_limited(api_client, real) == 3

    for forged in (
        {"X-Client-IP": "203.0.113.8"},
        SIGNED | {"X-Client-IP": "203.0.113.8"},
        SIGNED | {"X-Client-IP-Signature": "é".encode("latin-1")},
        {"X-Forwarded-For": "203.0.113.8"},
    ):
        assert _attempts_until_limited(api_client, real | forged) == 0


def test_no_secret_means_no_client_ip_is_trusted(api_client, monkeypatch) -> None:
    monkeypatch.setattr(settings, "better_auth_secret", SecretStr(""))
    signed_with_nothing = {
        "X-Client-IP": "203.0.113.8",
        "X-Client-IP-Signature": hmac.new(
            b"", b"client-ip:203.0.113.8", hashlib.sha256
        ).hexdigest(),
    }
    real = {"X-Real-IP": "198.51.100.1"}

    assert _attempts_until_limited(api_client, real) == 3
    assert _attempts_until_limited(api_client, real | signed_with_nothing) == 0
