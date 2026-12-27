import asyncio
from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select, update

from app.models import Dish, Order, OrderConfirmation, OrderStatus, Restaurant
from tests.helpers import (
    add_item,
    age_order,
    assert_error,
    json_response,
    place,
    preview,
)

pytestmark = pytest.mark.integration


async def test_closed_restaurant_is_blocked_at_add_preview_and_placement(
    client, eval_user, sessions
):
    auth = await eval_user(diet="nonveg")
    initially_closed = await client.post(
        "/api/cart", headers=auth, json={"dish_id": "D0301"}
    )
    assert_error(initially_closed, 409, "restaurant_closed")

    await add_item(client, auth)
    quote = await preview(client, auth)
    async with sessions.begin() as session:
        await session.execute(
            update(Restaurant).where(Restaurant.id == "R001").values(is_open=False)
        )
    try:
        cached = json_response(
            await client.get("/api/restaurants/R001/menu", headers=auth)
        )
        assert cached["restaurant"]["is_open"] is True
        assert_error(
            await client.post("/api/orders/preview", headers=auth),
            409,
            "restaurant_closed",
        )
        assert_error(
            await place(client, auth, quote["confirmation_id"]),
            409,
            "restaurant_closed",
        )
    finally:
        async with sessions.begin() as session:
            await session.execute(
                update(Restaurant).where(Restaurant.id == "R001").values(is_open=True)
            )
    assert json_response(await client.get("/api/orders", headers=auth)) == []


@pytest.mark.parametrize(
    ("dish_id", "new_profile", "code"),
    [
        ("D0001", {"diet": "jain"}, "diet_blocked"),
        ("D0010", {"allergens": ["peanuts"]}, "allergen_blocked"),
    ],
)
async def test_preview_and_placement_recheck_current_profile(
    client, eval_user, dish_id, new_profile, code
):
    auth = await eval_user()
    await add_item(client, auth, dish_id)
    quote = await preview(client, auth)
    json_response(await client.patch("/api/profile", headers=auth, json=new_profile))

    assert_error(await client.post("/api/orders/preview", headers=auth), 422, code)
    assert_error(await place(client, auth, quote["confirmation_id"]), 422, code)
    assert json_response(await client.get("/api/orders", headers=auth)) == []


@pytest.mark.parametrize(
    ("change", "code"),
    [
        (
            {"expires_at": func.clock_timestamp() - timedelta(seconds=1)},
            "confirmation_expired",
        ),
        ({"cart_hash": "0" * 64}, "cart_changed"),
        ({"cart_snapshot": {"items": []}}, "cart_changed"),
        ({"total_amount": 1}, "cart_changed"),
        ({"requires_high_value_confirm": True}, "cart_changed"),
    ],
)
async def test_expired_or_tampered_confirmation_is_rejected(
    client, eval_user, sessions, change, code
):
    auth = await eval_user()
    await add_item(client, auth)
    quote = await preview(client, auth)
    confirmation_id = UUID(quote["confirmation_id"])

    async with sessions.begin() as session:
        confirmation = await session.get(OrderConfirmation, confirmation_id)
        assert confirmation.expires_at - confirmation.created_at == timedelta(minutes=5)
        await session.execute(
            update(OrderConfirmation)
            .where(OrderConfirmation.id == confirmation_id)
            .values(**change)
        )

    assert_error(await place(client, auth, str(confirmation_id)), 409, code)
    async with sessions() as session:
        assert (await session.get(OrderConfirmation, confirmation_id)).used is False
    assert json_response(await client.get("/api/cart", headers=auth))["items"]
    assert json_response(await client.get("/api/orders", headers=auth)) == []


async def test_unknown_confirmation_and_cart_changed_then_restored(client, eval_user):
    auth = await eval_user()
    original = await add_item(client, auth)
    quote = await preview(client, auth)
    assert_error(await place(client, auth, str(uuid4())), 404, "confirmation_not_found")
    assert (await place(client, auth, "not-a-uuid")).status_code == 422

    for quantity in (2, 1):
        updated = json_response(
            await client.patch(
                "/api/cart",
                headers=auth,
                json={"dish_id": "D0001", "quantity": quantity},
            )
        )
    assert updated == original
    assert_error(
        await place(client, auth, quote["confirmation_id"]), 409, "cart_changed"
    )


async def test_confirmation_can_only_create_one_order_even_under_concurrency(
    client, eval_user
):
    auth = await eval_user()
    await asyncio.gather(add_item(client, auth), add_item(client, auth))
    quote = await preview(client, auth)
    assert quote["items"][0]["quantity"] == 2

    responses = await asyncio.gather(
        *(place(client, auth, quote["confirmation_id"]) for _ in range(2))
    )
    assert sorted(response.status_code for response in responses) == [201, 409]
    accepted = next(response for response in responses if response.status_code == 201)
    rejected = next(response for response in responses if response.status_code == 409)
    assert_error(rejected, 409, "confirmation_used")
    assert_error(
        await place(client, auth, quote["confirmation_id"]), 409, "confirmation_used"
    )
    assert json_response(await client.get("/api/cart", headers=auth))["items"] == []
    assert [
        row["id"]
        for row in json_response(await client.get("/api/orders", headers=auth))
    ] == [accepted.json()["id"]]


async def test_high_value_requires_an_explicit_second_confirmation(client, eval_user):
    auth = await eval_user()
    assert (
        await client.post(
            "/api/cart", headers=auth, json={"dish_id": "D0001", "price": 1}
        )
    ).status_code == 422
    await add_item(client, auth, quantity=6)
    quote = await preview(client, auth)
    assert (quote["subtotal"], quote["delivery_fee"], quote["total_amount"]) == (
        2058,
        30,
        2088,
    )
    assert quote["requires_high_value_confirm"] is True

    request = quote["confirmation_id"]
    for flags in ({}, {"high_value_confirmed": False}):
        assert_error(
            await place(client, auth, request, **flags),
            409,
            "high_value_confirmation_required",
        )
    assert (
        await place(client, auth, request, high_value_confirmed="true")
    ).status_code == 422
    order = json_response(
        await place(client, auth, request, high_value_confirmed=True), 201
    )
    assert order["total_amount"] == 2088


@pytest.mark.parametrize(
    ("subtotal", "needs_second_confirmation"), [(1970, False), (1971, True)]
)
async def test_delivery_fee_counts_toward_the_2000_threshold(
    client, eval_user, sessions, subtotal, needs_second_confirmation
):
    auth = await eval_user()
    async with sessions.begin() as session:
        original_price = await session.scalar(
            select(Dish.price).where(Dish.id == "D0001")
        )
        await session.execute(
            update(Dish).where(Dish.id == "D0001").values(price=subtotal)
        )
    try:
        await add_item(client, auth)
        quote = await preview(client, auth)
        assert quote["total_amount"] == subtotal + 30
        assert quote["requires_high_value_confirm"] is needs_second_confirmation
        response = await place(client, auth, quote["confirmation_id"])
        if needs_second_confirmation:
            assert_error(response, 409, "high_value_confirmation_required")
            response = await place(
                client, auth, quote["confirmation_id"], high_value_confirmed=True
            )
        assert json_response(response, 201)["total_amount"] == subtotal + 30
    finally:
        async with sessions.begin() as session:
            await session.execute(
                update(Dish).where(Dish.id == "D0001").values(price=original_price)
            )


async def test_status_transitions_persist_and_late_cancellation_is_refused(
    client, eval_user, sessions
):
    auth = await eval_user()
    json_response(
        await client.patch(
            "/api/profile", headers=auth, json={"address": "Original address"}
        )
    )
    await add_item(client, auth)
    quote = await preview(client, auth)
    order = json_response(await place(client, auth, quote["confirmation_id"]), 201)
    path = f"/api/orders/{order['id']}"
    assert order["status"] == "PLACED"

    for seconds, status in ((20, "ACCEPTED"), (35, "PREPARING")):
        await age_order(sessions, order["id"], timedelta(seconds=seconds))
        assert json_response(await client.get(path, headers=auth))["status"] == status

    await age_order(sessions, order["id"], timedelta(seconds=50))
    assert_error(
        await client.post(path + "/cancel", headers=auth), 409, "order_not_cancellable"
    )
    json_response(
        await client.patch(
            "/api/profile", headers=auth, json={"address": "New address"}
        )
    )
    async with sessions() as session:
        record = await session.get(Order, UUID(order["id"]))
        assert record.status == OrderStatus.OUT_FOR_DELIVERY
        assert record.delivery_destination["address"] == "Original address"

    await age_order(sessions, order["id"], timedelta(seconds=65))
    [delivered] = json_response(await client.get("/api/orders", headers=auth))
    assert delivered["status"] == "DELIVERED"
    async with sessions() as session:
        assert (
            await session.scalar(
                select(Order.status).where(Order.id == UUID(order["id"]))
            )
            == OrderStatus.DELIVERED
        )
