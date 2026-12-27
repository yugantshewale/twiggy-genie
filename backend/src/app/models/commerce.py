from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    false,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class OrderStatus(StrEnum):
    PLACED = "PLACED"
    ACCEPTED = "ACCEPTED"
    PREPARING = "PREPARING"
    OUT_FOR_DELIVERY = "OUT_FOR_DELIVERY"
    DELIVERED = "DELIVERED"
    CANCELLED = "CANCELLED"


class Cart(Base):
    __tablename__ = "carts"
    __table_args__ = (
        UniqueConstraint("id", "restaurant_id", name="uq_carts_id_restaurant"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True
    )
    restaurant_id: Mapped[str] = mapped_column(ForeignKey("restaurants.id"))
    revision: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))


class CartItem(Base):
    __tablename__ = "cart_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ("cart_id", "restaurant_id"),
            ("carts.id", "carts.restaurant_id"),
            name="fk_cart_items_cart_restaurant",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ("dish_id", "restaurant_id"),
            ("dishes.id", "dishes.restaurant_id"),
            name="fk_cart_items_dish_restaurant",
        ),
        CheckConstraint("quantity > 0", name="cart_item_positive_quantity"),
    )

    cart_id: Mapped[UUID] = mapped_column(primary_key=True)
    dish_id: Mapped[str] = mapped_column(String(32), primary_key=True, index=True)
    restaurant_id: Mapped[str] = mapped_column(String(32))
    quantity: Mapped[int]


class OrderConfirmation(Base):
    __tablename__ = "order_confirmations"
    __table_args__ = (
        CheckConstraint("total_amount >= 0", name="confirmation_nonnegative_total"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    cart_hash: Mapped[str] = mapped_column(String(64))
    cart_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB)
    total_amount: Mapped[int]
    requires_high_value_confirm: Mapped[bool]
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=text("now() + interval '5 minutes'"),
        index=True,
    )
    used: Mapped[bool] = mapped_column(server_default=false())
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint(
            "subtotal >= 0 AND delivery_fee >= 0 AND total_amount = subtotal + delivery_fee",
            name="order_consistent_amounts",
        ),
        CheckConstraint("eta_minutes >= 0", name="order_nonnegative_eta"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    restaurant_id: Mapped[str] = mapped_column(ForeignKey("restaurants.id"))
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    delivery_destination: Mapped[dict[str, str | float | None] | None] = mapped_column(
        JSONB(none_as_null=True)
    )
    subtotal: Mapped[int]
    delivery_fee: Mapped[int]
    total_amount: Mapped[int]
    status: Mapped[OrderStatus] = mapped_column(
        Enum(OrderStatus, name="order_status"), server_default=OrderStatus.PLACED.value
    )
    eta_minutes: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


Index("ix_orders_user_created", Order.user_id, Order.created_at.desc(), Order.id.desc())
