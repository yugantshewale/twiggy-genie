from fastapi import APIRouter

from app.api.dependencies import CurrentProfile, Sessions
from app.schemas import AddCartItem, CartView, SetCartItem
from app.services import cart_service

router = APIRouter(prefix="/api/cart", tags=["cart"])


@router.get("")
async def view_cart(profile: CurrentProfile, sessions: Sessions) -> CartView:
    return await cart_service.view_cart(sessions, profile.id)


@router.post("")
async def add_to_cart(
    body: AddCartItem, profile: CurrentProfile, sessions: Sessions
) -> CartView:
    return await cart_service.add_to_cart(sessions, profile.id, body)


@router.patch("")
async def set_cart_item(
    body: SetCartItem, profile: CurrentProfile, sessions: Sessions
) -> CartView:
    return await cart_service.set_cart_item(sessions, profile.id, body)


@router.delete("")
async def clear_cart(profile: CurrentProfile, sessions: Sessions) -> CartView:
    return await cart_service.clear_cart(sessions, profile.id)
