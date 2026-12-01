from functools import lru_cache
from collections import OrderedDict
from threading import Lock
from time import monotonic

import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient
from jwt.exceptions import PyJWKClientConnectionError

from .config import Settings, get_settings

bearer = HTTPBearer(auto_error=False)
_rate_lock = Lock()
_rate_windows: OrderedDict[str, tuple[float, int]] = OrderedDict()


def check_rate(user: str, limit: int):
    now = monotonic()
    with _rate_lock:
        while _rate_windows and next(iter(_rate_windows.values()))[0] <= now - 60:
            _rate_windows.popitem(last=False)
        start, count = _rate_windows.get(user, (now, 0))
        if count >= limit:
            raise HTTPException(
                429,
                "Too many requests; retry shortly",
                headers={"Retry-After": str(max(1, int(60 - (now - start))))},
            )
        if user not in _rate_windows and len(_rate_windows) >= 10000:
            raise HTTPException(503, "API capacity reached; retry shortly")
        _rate_windows[user] = (start, count + 1)


@lru_cache
def jwks_client(issuer: str) -> PyJWKClient:
    return PyJWKClient(f"{issuer}/.well-known/jwks.json", lifespan=300, timeout=5)


def verify_token(token: str, settings: Settings) -> str:
    try:
        key = jwks_client(settings.clerk_issuer).get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            issuer=settings.clerk_issuer,
            options={
                "require": ["exp", "iat", "nbf", "iss", "sub", "sid", "azp"],
                "verify_aud": False,
            },
            leeway=5,
        )
        if claims["azp"] not in settings.authorized_parties:
            raise ValueError("Invalid authorized party")
        if not isinstance(claims["sub"], str) or not claims["sub"].startswith("user_"):
            raise ValueError("Not a user session")
        if not isinstance(claims["sid"], str) or not claims["sid"].startswith("sess_"):
            raise ValueError("Not a session")
        if claims.get("sts") == "pending":
            raise ValueError("Incomplete session")
        return claims["sub"]
    except PyJWKClientConnectionError:
        raise HTTPException(503, "Authentication provider unavailable") from None
    except (jwt.PyJWTError, ValueError, TypeError, KeyError):
        raise HTTPException(
            401, "Invalid or expired Clerk session", headers={"WWW-Authenticate": "Bearer"}
        ) from None


def current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    settings: Settings = Depends(get_settings),
) -> str:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(401, "Clerk session required", headers={"WWW-Authenticate": "Bearer"})
    user = verify_token(credentials.credentials, settings)
    check_rate(user, settings.requests_per_minute)
    request.state.user_id = user
    return user
