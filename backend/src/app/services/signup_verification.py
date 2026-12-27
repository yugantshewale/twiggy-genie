import hmac
import secrets
import smtplib
import ssl
from datetime import timedelta
from email.message import EmailMessage
from uuid import UUID, uuid4

from anyio import CapacityLimiter, to_thread
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import undefer

from app.core.config import AppSettings
from app.models import SignupChallenge, User
from app.services.errors import ServiceError

_RESEND_COOLDOWN = timedelta(minutes=1)
_EXPIRY = timedelta(minutes=10)
_MAX_ATTEMPTS = 5
_MAIL_LIMITER = CapacityLimiter(4)


def _digest(settings: AppSettings, challenge_id: UUID, code: str) -> bytes:
    return hmac.digest(
        settings.jwt_secret.get_secret_value().encode(),
        b"twiggy:signup:" + challenge_id.bytes + code.encode("ascii"),
        "sha256",
    )


def _deliver(settings: AppSettings, email: str, code: str) -> None:
    if not (
        settings.smtp_host and settings.smtp_from
        and settings.smtp_username and settings.smtp_password
        and settings.smtp_password.get_secret_value()
    ):
        raise _unavailable()
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = email
    message["Subject"] = "Your Twiggy verification code"
    message.set_content(
        f"Your Twiggy signup code is {code}. It expires in 10 minutes.\n\n"
        "If you didn't request this code, you can ignore this email."
    )
    try:
        with smtplib.SMTP_SSL(
            settings.smtp_host,
            settings.smtp_port,
            timeout=5,
            context=ssl.create_default_context(),
        ) as smtp:
            smtp.login(
                settings.smtp_username, settings.smtp_password.get_secret_value()
            )
            smtp.send_message(message)
    except OSError:
        raise _unavailable() from None


def _unavailable() -> ServiceError:
    return ServiceError(
        "signup_email_unavailable", "Couldn’t send your code. Try again in a minute.", 503
    )


async def send_code(
    sessions: async_sessionmaker[AsyncSession], settings: AppSettings, email: str
) -> UUID:
    if not settings.smtp_host:
        raise _unavailable()
    challenge_id = uuid4()
    code = f"{secrets.randbelow(1_000_000):06d}"
    values = {
        "id": challenge_id,
        "digest": _digest(settings, challenge_id, code),
        "sent_at": func.clock_timestamp(),
        "attempts": 0,
    }
    reserve = (
        insert(SignupChallenge)
        .values(email=email, **values)
        .on_conflict_do_update(
            index_elements=[SignupChallenge.email],
            set_=values,
            where=SignupChallenge.sent_at <= func.clock_timestamp() - _RESEND_COOLDOWN,
        )
        .returning(SignupChallenge.id)
    )
    async with _MAIL_LIMITER, sessions.begin() as session:
        # Take the same row lock as verification before checking for an account.
        reserved = await session.scalar(reserve)
        if await session.scalar(select(User.id).where(User.email == email)):
            raise ServiceError("email_exists", "An account with this email already exists.")
        if reserved is None:
            raise ServiceError(
                "signup_resend_cooldown", "Wait a minute between verification emails.", 429
            )
        # Roll back the replacement if SMTP fails; the previous code stays valid.
        await to_thread.run_sync(_deliver, settings, email, code)
        await session.execute(
            update(SignupChallenge)
            .where(SignupChallenge.email == email)
            .values(sent_at=func.clock_timestamp())
        )
    return challenge_id


async def consume_code(
    session: AsyncSession,
    settings: AppSettings,
    email: str,
    challenge_id: UUID,
    code: str,
) -> bool:
    challenge = await session.scalar(
        select(SignupChallenge)
        .options(undefer(SignupChallenge.digest))
        .where(SignupChallenge.email == email, SignupChallenge.id == challenge_id)
        .with_for_update()
    )
    if challenge is None or challenge.attempts >= _MAX_ATTEMPTS:
        return False
    now = await session.scalar(select(func.clock_timestamp()))
    if challenge.sent_at + _EXPIRY <= now:
        return False
    if not hmac.compare_digest(challenge.digest, _digest(settings, challenge_id, code)):
        challenge.attempts += 1
        return False
    await session.delete(challenge)
    return True
