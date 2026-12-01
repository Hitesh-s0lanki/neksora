import time
from types import SimpleNamespace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException
from fastapi.testclient import TestClient

from neksora_backend import auth
from neksora_backend.config import Settings, get_settings
from neksora_backend.main import app


@pytest.fixture
def signing(monkeypatch):
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = private.public_key()
    monkeypatch.setattr(
        auth,
        "jwks_client",
        lambda issuer: SimpleNamespace(
            get_signing_key_from_jwt=lambda token: SimpleNamespace(key=public)
        ),
    )
    settings = Settings(
        database_url="postgresql://unused",
        clerk_issuer="https://test.clerk.accounts.dev",
        authorized_parties=["http://localhost:3001"],
    )
    now = int(time.time())
    claims = {
        "iss": settings.clerk_issuer,
        "sub": "user_valid",
        "sid": "sess_valid",
        "azp": "http://localhost:3001",
        "exp": now + 60,
        "iat": now,
        "nbf": now,
    }
    return private, settings, claims


def test_valid_session(signing):
    private, settings, claims = signing
    assert (
        auth.verify_token(jwt.encode(claims, private, algorithm="RS256"), settings) == "user_valid"
    )


@pytest.mark.parametrize(
    "change",
    [
        {"exp": 1},
        {"iss": "https://attacker.example"},
        {"azp": "https://attacker.example"},
        {"sub": "machine_1"},
        {"sid": "machine_1"},
        {"sts": "pending"},
        {"nbf": 9999999999},
    ],
)
def test_invalid_claims(signing, change):
    private, settings, claims = signing
    with pytest.raises(HTTPException) as error:
        auth.verify_token(jwt.encode({**claims, **change}, private, algorithm="RS256"), settings)
    assert error.value.status_code == 401


def test_signature_missing_claims_and_algorithm(signing):
    private, settings, claims = signing
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    for token in [
        jwt.encode(claims, other, algorithm="RS256"),
        jwt.encode({k: v for k, v in claims.items() if k != "azp"}, private, algorithm="RS256"),
        jwt.encode(claims, "attack-secret-which-is-long-enough", algorithm="HS256"),
        "pk_browser-key",
        "invalid",
    ]:
        with pytest.raises(HTTPException) as error:
            auth.verify_token(token, settings)
        assert error.value.status_code == 401


def test_unauthenticated_api_and_health(signing):
    _, settings, _ = signing
    app.dependency_overrides[get_settings] = lambda: settings
    try:
        client = TestClient(app)
        assert client.get("/healthz").status_code == 200
        assert client.get("/v1/me").status_code == 401
        assert (
            client.get("/v1/me", headers={"Authorization": "Bearer pk_collection"}).status_code
            == 401
        )
        assert client.get("/healthz").headers["cache-control"] == "no-store"
    finally:
        app.dependency_overrides.clear()


def test_jwks_unavailable_is_retryable(signing, monkeypatch):
    private, settings, claims = signing

    def unavailable(token):
        from jwt.exceptions import PyJWKClientConnectionError

        raise PyJWKClientConnectionError("Offline")

    monkeypatch.setattr(
        auth, "jwks_client", lambda issuer: SimpleNamespace(get_signing_key_from_jwt=unavailable)
    )
    with pytest.raises(HTTPException) as error:
        auth.verify_token(jwt.encode(claims, private, algorithm="RS256"), settings)
    assert error.value.status_code == 503


def test_authenticated_request_rate_limit(monkeypatch):
    monkeypatch.setattr(auth, "_rate_windows", auth.OrderedDict())
    clock = [100.0]
    monkeypatch.setattr(auth, "monotonic", lambda: clock[0])
    auth.check_rate("user_limited", 2)
    auth.check_rate("user_limited", 2)
    with pytest.raises(HTTPException) as error:
        auth.check_rate("user_limited", 2)
    assert error.value.status_code == 429
    assert int(error.value.headers["Retry-After"]) > 0
    clock[0] = 161.0
    auth.check_rate("user_limited", 2)
