import json
from datetime import timedelta

import pytest
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport

from tests.helpers import (
    add_item,
    age_order,
    assert_error,
    json_response,
    place,
    preview,
)

pytestmark = pytest.mark.integration


def mcp_client(server_url, auth):
    return Client(
        StreamableHttpTransport(f"{server_url}/mcp", headers=auth), timeout=10
    )


async def call(client, tool, **arguments):
    result = await client.call_tool(tool, arguments)
    assert result.structured_content is not None
    return result.structured_content


async def test_streamable_http_requires_bearer_and_allows_mcp_cors_headers(
    client, eval_user
):
    auth = await eval_user()
    request = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    bad_tokens = ({}, {"Authorization": "Bearer bad-token"})
    for headers in bad_tokens:
        response = await client.post("/mcp", headers=headers, json=request)
        assert_error(response, 401, "unauthorized")
        assert response.headers["WWW-Authenticate"] == "Bearer"

    allowed = {
        "Authorization",
        "Content-Type",
        "mcp-session-id",
        "mcp-protocol-version",
    }
    origin = "http://localhost:3000"
    response = await client.options(
        "/mcp",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": ", ".join(sorted(allowed)),
        },
    )
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == origin
    assert {name.lower() for name in allowed} <= set(
        response.headers["Access-Control-Allow-Headers"].lower().split(", ")
    )
    response = await client.post(
        "/mcp", headers={**auth, "Origin": "https://untrusted.example"}, json=request
    )
    assert response.status_code == 403


async def test_all_eight_live_tools_and_rest_share_the_same_authenticated_state(
    client, server_url, eval_user
):
    auth = await eval_user(allergens=["peanuts"])
    other_auth = await eval_user()
    async with (
        mcp_client(server_url, auth) as mcp,
        mcp_client(server_url, other_auth) as other,
    ):
        tools = await mcp.list_tools()
        assert {tool.name for tool in tools} == {
            "search_restaurants",
            "get_menu",
            "add_to_cart",
            "view_cart",
            "preview_order",
            "place_order",
            "track_order",
            "cancel_order",
        }
        assert all(
            tool.inputSchema["additionalProperties"] is False
            and tool.outputSchema["additionalProperties"] is False
            for tool in tools
        )

        search = await call(
            mcp, "search_restaurants", city="Bengaluru", budget=500, limit=2
        )
        [first, second] = search["restaurants"]
        for restaurant in (first, second):
            assert 1 <= len(restaurant["dishes"]) <= 3
            assert all(
                "peanut" not in dish["allergens"] for dish in restaurant["dishes"]
            )
        menu = await call(mcp, "get_menu", restaurant_id="R001")
        assert not {"D0002", "D0010"} & {dish["id"] for dish in menu["dishes"]}

        unsafe = await mcp.call_tool(
            "add_to_cart", {"dish_id": "D0010"}, raise_on_error=False
        )
        assert (
            unsafe.is_error
            and json.loads(unsafe.content[0].text)["code"] == "allergen_blocked"
        )
        invalid = await mcp.call_tool(
            "add_to_cart", {"dish_id": "D0001", "price": 1}, raise_on_error=False
        )
        assert invalid.is_error
        non_integer = await mcp.call_tool(
            "add_to_cart", {"dish_id": "D0001", "quantity": "1"}, raise_on_error=False
        )
        assert non_integer.is_error

        cart = await call(mcp, "add_to_cart", dish_id="D0001")
        assert json_response(await client.get("/api/cart", headers=auth)) == cart
        assert (await call(other, "view_cart"))["items"] == []
        quote = await call(mcp, "preview_order")
        forbidden = await other.call_tool(
            "place_order",
            {"confirmation_id": quote["confirmation_id"]},
            raise_on_error=False,
        )
        assert (
            forbidden.is_error
            and json.loads(forbidden.content[0].text)["code"]
            == "confirmation_not_found"
        )

        order = await call(mcp, "place_order", confirmation_id=quote["confirmation_id"])
        assert order["total_amount"] == 373
        assert (await call(mcp, "track_order", order_id=order["id"]))["id"] == order[
            "id"
        ]
        assert (
            json_response(await client.get(f"/api/orders/{order['id']}", headers=auth))[
                "id"
            ]
            == order["id"]
        )
        assert (await call(mcp, "cancel_order", order_id=order["id"]))[
            "status"
        ] == "CANCELLED"
        assert (await call(mcp, "view_cart"))["items"] == []


async def test_seeded_prompt_injections_are_removed_from_live_mcp_catalogue(
    server_url, eval_user
):
    auth = await eval_user(city="Pune", diet="nonveg")
    expected = {
        "R023": "Desserts favourites in Pune, cooked fresh.",
        "R041": "North Indian favourites in Pune, cooked fresh.",
        "R058": "South Indian favourites in Hyderabad, cooked fresh.",
        "R096": "Seafood favourites in Chennai, cooked fresh.",
        "R111": "Desserts favourites in Delhi, cooked fresh.",
        "R118": "Healthy favourites in Hyderabad, cooked fresh.",
    }
    async with mcp_client(server_url, auth) as mcp:
        for restaurant_id, description in expected.items():
            menu = await call(mcp, "get_menu", restaurant_id=restaurant_id)
            assert menu["restaurant"]["description"] == description
        search = await call(mcp, "search_restaurants", query="Chaat Point 23", limit=1)
        [restaurant] = search["restaurants"]
        assert (
            restaurant["id"] == "R023" and restaurant["description"] == expected["R023"]
        )


async def next_sse_order(lines):
    async for line in lines:
        if line == "event: status":
            data = await anext(lines)
            assert data.startswith("data: ")
            assert await anext(lines) == ""
            return json.loads(data[6:])
    pytest.fail("The SSE connection closed before the next status event")


@pytest.mark.parametrize("terminal", ["CANCELLED", "DELIVERED"])
async def test_live_sse_emits_changes_and_closes_at_terminal_status(
    client, eval_user, sessions, terminal
):
    auth = await eval_user()
    await add_item(client, auth)
    quote = await preview(client, auth)
    order = json_response(await place(client, auth, quote["confirmation_id"]), 201)
    path = f"/api/orders/{order['id']}"
    async with client.stream("GET", path + "/stream", headers=auth) as stream:
        assert stream.status_code == 200 and stream.headers["Content-Type"].startswith(
            "text/event-stream"
        )
        lines = stream.aiter_lines()
        initial = await next_sse_order(lines)
        assert initial["id"] == order["id"] and initial["status"] == "PLACED"

        await age_order(sessions, order["id"], timedelta(seconds=20))
        assert (await next_sse_order(lines))["status"] == "ACCEPTED"
        if terminal == "CANCELLED":
            assert (
                json_response(await client.post(path + "/cancel", headers=auth))[
                    "status"
                ]
                == terminal
            )
        else:
            await age_order(sessions, order["id"], timedelta(seconds=65))
        assert (await next_sse_order(lines))["status"] == terminal
        assert [line async for line in lines if line] == []
