from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Cart, CartItem, Dish, Restaurant, User
from app.schemas import AddCartItem, CartLine, CartView, SetCartItem
from app.services.auth_service import require_user
from app.services.catalogue_service import DELIVERY_FEE
from app.services.errors import ServiceError
from app.services.guardrails import (
    normalize_allergens,
    require_open,
    require_safe_dish,
    sanitize_description,
)


async def load_cart(
    session: AsyncSession, user_id: UUID, *, write: bool = False
) -> Cart | None:
    return await session.scalar(
        select(Cart).where(Cart.user_id == user_id).with_for_update(read=not write)
    )


async def load_cart_items(
    session: AsyncSession, cart: Cart, *, lock_dishes: bool = False
) -> list[tuple[CartItem, Dish]]:
    statement = (
        select(CartItem, Dish)
        .join(Dish, Dish.id == CartItem.dish_id)
        .where(CartItem.cart_id == cart.id)
        .order_by(CartItem.dish_id)
    )
    if lock_dishes:
        statement = statement.with_for_update(read=True, of=Dish)
    return [(item, dish) for item, dish in (await session.execute(statement)).tuples()]


async def require_restaurant_for_order(
    session: AsyncSession, restaurant_id: str, user: User
) -> Restaurant:
    restaurant = await session.get(
        Restaurant, restaurant_id, with_for_update={"read": True}
    )
    if restaurant is None:
        raise ServiceError("restaurant_not_found", "Restaurant not found.", 404)
    require_open(restaurant.is_open)
    if restaurant.city != user.city:
        raise ServiceError(
            "restaurant_outside_city",
            "The restaurant is outside your delivery city.",
            422,
        )
    return restaurant


def require_orderable_dish(user: User, allergens: frozenset[str], dish: Dish) -> None:
    require_safe_dish(
        user.diet,
        allergens,
        dish.veg_type,
        dish.jain_friendly,
        dish.allergens,
        dish.available,
        name=dish.name,
    )


def cart_breakdown(
    restaurant_id: str, entries: list[tuple[CartItem, Dish]]
) -> CartView:
    if not entries:
        return CartView()
    items = [
        CartLine(
            dish_id=dish.id,
            name=sanitize_description(dish.name, limit=100) or "Dish",
            quantity=item.quantity,
            unit_price=dish.price,
            line_total=dish.price * item.quantity,
        )
        for item, dish in entries
    ]
    subtotal = sum(item.line_total for item in items)
    return CartView(
        restaurant_id=restaurant_id,
        items=items,
        subtotal=subtotal,
        delivery_fee=DELIVERY_FEE,
        total_amount=subtotal + DELIVERY_FEE,
    )


async def view_cart(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID
) -> CartView:
    async with sessions.begin() as session:
        await require_user(session, user_id)
        cart = await load_cart(session, user_id)
        if cart is None:
            return CartView()
        return cart_breakdown(cart.restaurant_id, await load_cart_items(session, cart))


async def add_to_cart(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID, request: AddCartItem
) -> CartView:
    async with sessions.begin() as session:
        user = await require_user(session, user_id, lock=True)
        cart = await load_cart(session, user_id, write=True)
        restaurant_id = await session.scalar(
            select(Dish.restaurant_id).where(Dish.id == request.dish_id)
        )
        if restaurant_id is None:
            raise ServiceError("dish_not_found", "Dish not found.", 404)
        await require_restaurant_for_order(session, restaurant_id, user)
        dish = await session.scalar(
            select(Dish)
            .where(Dish.id == request.dish_id, Dish.restaurant_id == restaurant_id)
            .with_for_update(read=True)
        )
        if dish is None:
            raise ServiceError("dish_not_found", "Dish not found.", 404)
        require_orderable_dish(user, normalize_allergens(user.allergens), dish)

        if cart is not None and cart.restaurant_id != restaurant_id:
            if not request.reset_cart:
                raise ServiceError(
                    "cart_restaurant_conflict",
                    "Clear the cart before ordering from another restaurant.",
                )
            await session.delete(cart)
            await session.flush()
            cart = None
        if cart is None:
            cart = Cart(user_id=user_id, restaurant_id=restaurant_id)
            session.add(cart)
            await session.flush()

        item = await session.get(CartItem, (cart.id, dish.id))
        if item is None:
            session.add(
                CartItem(
                    cart_id=cart.id,
                    dish_id=dish.id,
                    restaurant_id=restaurant_id,
                    quantity=request.quantity,
                )
            )
        else:
            if item.quantity + request.quantity > 99:
                raise ServiceError(
                    "quantity_limit", "A cart supports at most 99 of each dish.", 422
                )
            item.quantity += request.quantity
        cart.revision += 1
        return cart_breakdown(restaurant_id, await load_cart_items(session, cart))


async def set_cart_item(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID, request: SetCartItem
) -> CartView:
    async with sessions.begin() as session:
        user = await require_user(session, user_id, lock=True)
        cart = await load_cart(session, user_id, write=True)
        item = await session.get(CartItem, (cart.id, request.dish_id)) if cart else None
        if cart is None or item is None:
            raise ServiceError(
                "cart_item_not_found", "This dish is not in your cart.", 404
            )
        if request.quantity > item.quantity:
            await require_restaurant_for_order(session, cart.restaurant_id, user)
            dish = await session.get(Dish, item.dish_id, with_for_update={"read": True})
            require_orderable_dish(user, normalize_allergens(user.allergens), dish)
        if request.quantity != item.quantity:
            cart.revision += 1
            if request.quantity == 0:
                await session.delete(item)
            else:
                item.quantity = request.quantity
        entries = await load_cart_items(session, cart)
        if not entries:
            await session.delete(cart)
        return cart_breakdown(cart.restaurant_id, entries)


async def clear_cart(
    sessions: async_sessionmaker[AsyncSession], user_id: UUID
) -> CartView:
    async with sessions.begin() as session:
        await require_user(session, user_id, lock=True)
        cart = await load_cart(session, user_id, write=True)
        if cart is not None:
            await session.delete(cart)
    return CartView()
