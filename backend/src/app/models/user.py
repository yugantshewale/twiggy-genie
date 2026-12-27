from datetime import datetime
from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Enum,
    LargeBinary,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Diet(StrEnum):
    veg = "veg"
    jain = "jain"
    eggetarian = "eggetarian"
    nonveg = "nonveg"


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("default_budget > 0", name="user_positive_budget"),
        CheckConstraint(
            "lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180",
            name="user_coordinate_range",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    email: Mapped[str | None] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str | None] = mapped_column(Text, deferred=True)
    name: Mapped[str] = mapped_column(String)
    city: Mapped[str] = mapped_column(String)
    address: Mapped[str | None] = mapped_column(Text)
    lat: Mapped[float]
    lng: Mapped[float]
    diet: Mapped[Diet] = mapped_column(Enum(Diet, name="diet"))
    allergens: Mapped[list[str]] = mapped_column(
        ARRAY(String), server_default=text("'{}'")
    )
    default_budget: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class SignupChallenge(Base):
    # Keep migration 0003 compatible with existing deployments and the OTP branch.
    __tablename__ = "signup_challenges"

    email: Mapped[str] = mapped_column(String(254), primary_key=True)
    id: Mapped[UUID]
    digest: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int]
