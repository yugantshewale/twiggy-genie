import asyncio
from collections.abc import AsyncIterator
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse

from app.api.dependencies import CurrentProfile, Sessions
from app.models import OrderStatus
from app.schemas import OrderPage, OrderPreview, OrderView, PlaceOrder
from app.services import order_service

router = APIRouter(prefix="/api/orders", tags=["orders"])
_TERMINAL_STATUSES = frozenset({OrderStatus.DELIVERED, OrderStatus.CANCELLED})
_POLL_SECONDS = 2


@router.get("")
async def list_orders(
    page: Annotated[OrderPage, Query()], profile: CurrentProfile, sessions: Sessions
) -> list[OrderView]:
    return await order_service.list_orders(
        sessions, profile.id, limit=page.limit, offset=page.offset
    )


@router.post("/preview")
async def preview_order(profile: CurrentProfile, sessions: Sessions) -> OrderPreview:
    return await order_service.preview_order(sessions, profile.id)


@router.post("", status_code=201)
async def place_order(
    body: PlaceOrder, profile: CurrentProfile, sessions: Sessions
) -> OrderView:
    return await order_service.place_order(sessions, profile.id, body)


@router.get("/{order_id}")
async def track_order(
    order_id: UUID, profile: CurrentProfile, sessions: Sessions
) -> OrderView:
    return await order_service.track_order(sessions, profile.id, order_id)


@router.post("/{order_id}/cancel")
async def cancel_order(
    order_id: UUID, profile: CurrentProfile, sessions: Sessions
) -> OrderView:
    return await order_service.cancel_order(sessions, profile.id, order_id)


@router.get(
    "/{order_id}/stream",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}}},
)
async def stream_order(
    order_id: UUID, profile: CurrentProfile, sessions: Sessions
) -> StreamingResponse:
    initial = await order_service.track_order(sessions, profile.id, order_id)

    async def events() -> AsyncIterator[str]:
        order = initial
        last_status = None
        while True:
            if order.status != last_status:
                yield f"event: status\ndata: {order.model_dump_json()}\n\n"
                last_status = order.status
            if order.status in _TERMINAL_STATUSES:
                return
            await asyncio.sleep(_POLL_SECONDS)
            order = await order_service.track_order(sessions, profile.id, order_id)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
