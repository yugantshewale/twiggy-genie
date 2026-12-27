from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
from anyio import CapacityLimiter, to_thread
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import undefer

from app.core.config import AppSettings
from app.models import User
from app.schemas import (
    EvaluationRequest,
    LoginRequest,
    Profile,
    ProfilePatch,
    VerifiedSignupRequest,
)
from app.services.signup_verification import consume_code
from app.services.errors import ServiceError
from app.services.guardrails import normalize_allergens

_ISSUER = "twiggy"
_AUDIENCE = "twiggy-backend"
_ALGORITHM = "HS256"
_PASSWORD_HASHER = PasswordHasher()
_PASSWORD_LIMITER = CapacityLimiter(4)
# Match the cost of a real lookup when the email is absent.
_DUMMY_HASH = (
    "$argon2id$v=19$m=65536,t=3,p=4$AAAAAAAAAAAAAAAAAAAAAA"
    "$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
)

_CITY_CENTERS = {
    "bengaluru": ("Bengaluru", 12.9716, 77.5946),
    "mumbai": ("Mumbai", 19.0760, 72.8777),
    "delhi": ("Delhi", 28.6139, 77.2090),
    "hyderabad": ("Hyderabad", 17.3850, 78.4867),
    "chennai": ("Chennai", 13.0827, 80.2707),
    "pune": ("Pune", 18.5204, 73.8567),
}
_CITY_ALIASES = {"bangalore": "bengaluru", "new delhi": "delhi"}


def resolve_city(value: str) -> tuple[str, float, float]:
    key = value.strip().casefold()
    city = _CITY_CENTERS.get(_CITY_ALIASES.get(key, key))
    if city is None:
        raise ServiceError("unsupported_city", "Twiggy does not serve this city.", 422)
    return city


def issue_token(settings: AppSettings, user_id: UUID) -> str:
    issued_at = datetime.now(UTC)
    return jwt.encode(
        {
            "sub": str(user_id),
            "iss": _ISSUER,
            "aud": _AUDIENCE,
            "iat": issued_at,
            "exp": issued_at + timedelta(minutes=settings.jwt_ttl_minutes),
        },
        settings.jwt_secret.get_secret_value(),
        algorithm=_ALGORITHM,
    )


def _unauthorized(message: str = "A valid Bearer token is required.") -> ServiceError:
    return ServiceError("unauthorized", message, 401)


def verify_bearer(settings: AppSettings, authorization: str | None) -> UUID:
    parts = (authorization or "").split()
    if len(parts) != 2 or parts[0].casefold() != "bearer" or len(parts[1]) > 4096:
        raise _unauthorized()
    try:
        claims = jwt.decode(
            parts[1],
            settings.jwt_secret.get_secret_value(),
            algorithms=[_ALGORITHM],
            audience=_AUDIENCE,
            issuer=_ISSUER,
            options={"require": ["sub", "iat", "exp", "iss", "aud"]},
        )
        return UUID(claims["sub"])
    except (jwt.InvalidTokenError, ValueError):
        raise _unauthorized() from None


async def require_user(
    session: AsyncSession, user_id: UUID, *, lock: bool = False
) -> User:
    user = await session.get(User, user_id, with_for_update=lock or None)
    if user is None:
        raise _unauthorized()
    return user


async def create_evaluation_user(
    sessions: async_sessionmaker[AsyncSession],
    settings: AppSettings,
    request: EvaluationRequest,
) -> str:
    city, lat, lng = resolve_city(request.city)
    async with sessions.begin() as session:
        user = User(
            name="Evaluation User",
            city=city,
            lat=lat,
            lng=lng,
            diet=request.diet,
            allergens=sorted(normalize_allergens(request.allergens)),
            default_budget=request.budget,
        )
        session.add(user)
        await session.flush()
    return issue_token(settings, user.id)


async def signup(
    sessions: async_sessionmaker[AsyncSession],
    settings: AppSettings,
    request: VerifiedSignupRequest,
) -> str:
    city, lat, lng = resolve_city(request.city)
    email = request.email.casefold()
    try:
        async with sessions.begin() as session:
            verified = await consume_code(
                session, settings, email, request.challenge_id, request.code
            )
            if verified:
                password_hash = await to_thread.run_sync(
                    _PASSWORD_HASHER.hash,
                    request.password.get_secret_value(),
                    limiter=_PASSWORD_LIMITER,
                )
                user = User(
                    email=email,
                    password_hash=password_hash,
                    name=request.name,
                    city=city,
                    address=request.address,
                    lat=lat if request.lat is None else request.lat,
                    lng=lng if request.lng is None else request.lng,
                    diet=request.diet,
                    allergens=sorted(normalize_allergens(request.allergens)),
                    default_budget=request.default_budget,
                )
                session.add(user)
                await session.flush()
    except IntegrityError as exc:
        if getattr(exc.orig, "sqlstate", None) != "23505":
            raise
        raise ServiceError(
            "email_exists", "An account with this email already exists."
        ) from None
    if not verified:
        raise ServiceError(
            "invalid_signup_code",
            "That code is incorrect, expired, or out of attempts. Check the code or request a new one.",
            400,
        )
    return issue_token(settings, user.id)


async def login(
    sessions: async_sessionmaker[AsyncSession],
    settings: AppSettings,
    request: LoginRequest,
) -> str:
    async with sessions() as session:
        user = await session.scalar(
            select(User)
            .options(undefer(User.password_hash))
            .where(User.email == request.email.casefold())
        )
    stored_hash = user.password_hash if user else None
    try:
        await to_thread.run_sync(
            _PASSWORD_HASHER.verify,
            stored_hash or _DUMMY_HASH,
            request.password.get_secret_value(),
            limiter=_PASSWORD_LIMITER,
        )
    except (VerificationError, InvalidHashError):
        raise _unauthorized("Incorrect email or password.") from None
    if not user or not stored_hash:
        raise _unauthorized("Incorrect email or password.")
    if _PASSWORD_HASHER.check_needs_rehash(stored_hash):
        new_hash = await to_thread.run_sync(
            _PASSWORD_HASHER.hash,
            request.password.get_secret_value(),
            limiter=_PASSWORD_LIMITER,
        )
        async with sessions.begin() as session:
            current = await session.scalar(
                select(User)
                .options(undefer(User.password_hash))
                .where(User.id == user.id)
                .with_for_update()
            )
            if current and current.password_hash == stored_hash:
                current.password_hash = new_hash
    return issue_token(settings, user.id)


async def get_profile(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID
) -> Profile:
    async with sessions() as session:
        return Profile.model_validate(await require_user(session, user_id))


async def authenticate(
    sessions: async_sessionmaker[AsyncSession],
    settings: AppSettings,
    authorization: str | None,
) -> Profile:
    return await get_profile(sessions, verify_bearer(settings, authorization))


async def update_profile(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID, patch: ProfilePatch
) -> Profile:
    async with sessions.begin() as session:
        user = await require_user(session, user_id, lock=True)
        changes = patch.model_dump(exclude_unset=True)
        if patch.city is not None:
            city, lat, lng = resolve_city(patch.city)
            changes["city"] = city
            if city != user.city:
                if patch.lat is None:
                    changes.update(lat=lat, lng=lng)
                if "address" not in changes:
                    changes["address"] = None
        if patch.allergens is not None:
            changes["allergens"] = sorted(normalize_allergens(patch.allergens))
        for field, value in changes.items():
            setattr(user, field, value)
        return Profile.model_validate(user)
