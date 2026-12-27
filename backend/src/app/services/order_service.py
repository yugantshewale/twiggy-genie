import json
from datetime import datetime, timedelta
from hashlib import sha256
from hmac import compare_digest
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Cart, Order, OrderConfirmation, OrderStatus, User
from app.schemas import CartView, OrderPreview, OrderView, PlaceOrder
from app.services.auth_service import require_user
from app.services.cart_service import (
    cart_breakdown,
    load_cart,
    load_cart_items,
    require_orderable_dish,
    require_restaurant_for_order,
)
from app.services.catalogue_service import haversine_travel_minutes
from app.services.errors import ServiceError
from app.services.guardrails import normalize_allergens

_CONFIRMATION_TTL = timedelta(minutes=5)
_HIGH_VALUE_THRESHOLD = 2000
_STATUS_INTERVAL_SECONDS = 15
_ORDER_PROGRESS = (
    OrderStatus.PLACED,
    OrderStatus.ACCEPTED,
    OrderStatus.PREPARING,
    OrderStatus.OUT_FOR_DELIVERY,
    OrderStatus.DELIVERED,
)
_CANCELLABLE = frozenset(_ORDER_PROGRESS[:3])


async def _current_time(session: AsyncSession) -> datetime:
    return (await session.execute(select(func.clock_timestamp()))).scalar_one()


def _hash_snapshot(snapshot: dict[str, Any]) -> str:
    encoded = json.dumps(
        snapshot, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    )
    return sha256(encoded.encode()).hexdigest()


async def _validated_snapshot(
    session: AsyncSession, user: User, cart: Cart
) -> tuple[CartView, int, dict[str, Any]]:
    restaurant = await require_restaurant_for_order(session, cart.restaurant_id, user)
    entries = await load_cart_items(session, cart, lock_dishes=True)
    if not entries:
        raise ServiceError("empty_cart", "The cart is empty.")
    allergens = normalize_allergens(user.allergens)
    for _, dish in entries:
        require_orderable_dish(user, allergens, dish)
    breakdown = cart_breakdown(restaurant.id, entries)
    if breakdown.total_amount > 2_147_483_647:
        raise ServiceError(
            "order_total_too_large", "The order total is too large.", 422
        )
    eta = max(dish.prep_minutes for _, dish in entries) + haversine_travel_minutes(
        user.lat, user.lng, restaurant.lat, restaurant.lng
    )
    snapshot = {
        **breakdown.model_dump(mode="json"),
        "cart_id": str(cart.id),
        "cart_revision": cart.revision,
        "delivery_destination": {
            "address": user.address,
            "city": user.city,
            "lat": user.lat or 0.0,
            "lng": user.lng or 0.0,
        },
        "eta_minutes": eta,
    }
    return breakdown, eta, snapshot


async def preview_order(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID
) -> OrderPreview:
    async with sessions.begin() as session:
        user = await require_user(session, user_id, lock=True)
        cart = await load_cart(session, user_id, write=True)
        if cart is None:
            raise ServiceError("empty_cart", "The cart is empty.")
        breakdown, eta, snapshot = await _validated_snapshot(session, user, cart)
        now = await _current_time(session)
        confirmation = OrderConfirmation(
            user_id=user.id,
            cart_hash=_hash_snapshot(snapshot),
            cart_snapshot=snapshot,
            total_amount=breakdown.total_amount,
            requires_high_value_confirm=breakdown.total_amount > _HIGH_VALUE_THRESHOLD,
            created_at=now,
            expires_at=now + _CONFIRMATION_TTL,
        )
        session.add(confirmation)
        await session.flush()
        return OrderPreview(
            **breakdown.model_dump(),
            confirmation_id=confirmation.id,
            requires_high_value_confirm=confirmation.requires_high_value_confirm,
            expires_at=confirmation.expires_at,
            eta_minutes=eta,
        )


def _cart_changed() -> ServiceError:
    return ServiceError("cart_changed", "The cart changed. Preview the order again.")


def _require_unexpired(confirmation: OrderConfirmation, now: datetime) -> None:
    if confirmation.expires_at <= now:
        raise ServiceError(
            "confirmation_expired", "Confirmation expired. Preview the order again."
        )


async def place_order(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID, request: PlaceOrder
) -> OrderView:
    async with sessions.begin() as session:
        user = await require_user(session, user_id, lock=True)
        confirmation = await session.scalar(
            select(OrderConfirmation)
            .where(
                OrderConfirmation.id == request.confirmation_id,
                OrderConfirmation.user_id == user.id,
            )
            .with_for_update()
        )
        if confirmation is None:
            raise ServiceError("confirmation_not_found", "Confirmation not found.", 404)
        if confirmation.used:
            raise ServiceError(
                "confirmation_used", "This confirmation has already been used."
            )
        _require_unexpired(confirmation, await _current_time(session))
        cart = await load_cart(session, user_id, write=True)
        if cart is None:
            raise _cart_changed()
        breakdown, eta, snapshot = await _validated_snapshot(session, user, cart)
        high_value = breakdown.total_amount > _HIGH_VALUE_THRESHOLD
        expected_hash = _hash_snapshot(snapshot)
        if (
            not confirmation.cart_hash.isascii()
            or not compare_digest(expected_hash, confirmation.cart_hash)
            or not compare_digest(
                expected_hash, _hash_snapshot(confirmation.cart_snapshot)
            )
            or confirmation.total_amount != breakdown.total_amount
            or confirmation.requires_high_value_confirm != high_value
        ):
            raise _cart_changed()
        if high_value and request.high_value_confirmed is not True:
            raise ServiceError(
                "high_value_confirmation_required",
                "Explicit confirmation is required for orders over ₹2,000.",
            )
        now = await _current_time(session)
        _require_unexpired(confirmation, now)
        order = Order(
            user_id=user.id,
            restaurant_id=cart.restaurant_id,
            items=[line.model_dump(mode="json") for line in breakdown.items],
            delivery_destination=snapshot["delivery_destination"],
            subtotal=breakdown.subtotal,
            delivery_fee=breakdown.delivery_fee,
            total_amount=breakdown.total_amount,
            status=OrderStatus.PLACED,
            eta_minutes=eta,
            created_at=now,
            updated_at=now,
        )
        session.add(order)
        confirmation.used = True
        await session.delete(cart)
        await session.flush()
        return OrderView.model_validate(order, from_attributes=True)


def _advance_status(order: Order, now: datetime) -> None:
    if order.status in (OrderStatus.CANCELLED, OrderStatus.DELIVERED):
        return
    elapsed = (now - order.created_at).total_seconds()
    target = min(
        len(_ORDER_PROGRESS) - 1, int(max(0, elapsed) // _STATUS_INTERVAL_SECONDS)
    )
    if target > _ORDER_PROGRESS.index(order.status):
        order.status = _ORDER_PROGRESS[target]
        order.updated_at = now


async def _lock_order(session: AsyncSession, user_id: UUID, order_id: UUID) -> Order:
    order = await session.scalar(
        select(Order)
        .where(Order.id == order_id, Order.user_id == user_id)
        .with_for_update()
    )
    if order is None:
        raise ServiceError("order_not_found", "Order not found.", 404)
    return order


async def track_order(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID, order_id: UUID
) -> OrderView:
    async with sessions.begin() as session:
        order = await _lock_order(session, user_id, order_id)
        _advance_status(order, await _current_time(session))
        return OrderView.model_validate(order, from_attributes=True)


async def list_orders(
    sessions: async_sessionmaker[AsyncSession],
    user_id: UUID,
    *,
    limit: int = 25,
    offset: int = 0,
) -> list[OrderView]:
    async with sessions.begin() as session:
        orders = await session.scalars(
            select(Order)
            .where(Order.user_id == user_id)
            .order_by(Order.created_at.desc(), Order.id.desc())
            .limit(limit)
            .offset(offset)
            .with_for_update()
        )
        now = await _current_time(session)
        views = []
        for order in orders:
            _advance_status(order, now)
            views.append(OrderView.model_validate(order, from_attributes=True))
        return views


async def cancel_order(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID, order_id: UUID
) -> OrderView:
    async with sessions.begin() as session:
        order = await _lock_order(session, user_id, order_id)
        now = await _current_time(session)
        _advance_status(order, now)
        if order.status in _CANCELLABLE:
            order.status = OrderStatus.CANCELLED
            order.updated_at = now
        view = OrderView.model_validate(order, from_attributes=True)
    if view.status != OrderStatus.CANCELLED:
        raise ServiceError(
            "order_not_cancellable",
            "The order is already out for delivery or delivered.",
        )
    return view
