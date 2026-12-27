import os
from uuid import UUID

import pytest
from sqlalchemy import func, update
from sqlalchemy.engine import URL, make_url

from app.core.config import AppSettings
from app.models import Order

EVAL_PROFILE = {"city": "Bengaluru", "diet": "veg", "allergens": [], "budget": 500}


def maintenance_database_url(dsn: str) -> URL:
    url = make_url(dsn)
    if url.drivername != "postgresql+asyncpg" or not url.database:
        raise pytest.UsageError(
            "TWIGGY_TEST_DATABASE_URL must name a PostgreSQL maintenance database"
        )
    if {key.casefold() for key in url.query} & {"database", "dbname", "dsn"}:
        raise pytest.UsageError(
            "Use the URL path, not query parameters, to select the database"
        )
    return url


def server_env(settings: AppSettings) -> dict[str, str]:
    overrides = {
        "DATABASE_URL": settings.database_url.get_secret_value(),
        "DATABASE_POOL_SIZE": str(settings.database_pool_size),
        "DATABASE_MAX_OVERFLOW": str(settings.database_max_overflow),
        "DATABASE_POOL_TIMEOUT": str(settings.database_pool_timeout),
        "JWT_SECRET": settings.jwt_secret.get_secret_value(),
        "JWT_TTL_MINUTES": str(settings.jwt_ttl_minutes),
        "CORS_ORIGINS": '["http://localhost:3000"]',
        "MCP_ALLOWED_HOSTS": "[]",
    }
    return {
        key: value for key, value in os.environ.items() if key.upper() not in overrides
    } | overrides


def json_response(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def assert_error(response, status, code):
    assert json_response(response, status)["detail"]["code"] == code


async def add_item(client, auth, dish_id="D0001", quantity=1):
    response = await client.post(
        "/api/cart", headers=auth, json={"dish_id": dish_id, "quantity": quantity}
    )
    return json_response(response)


async def preview(client, auth):
    return json_response(await client.post("/api/orders/preview", headers=auth))


async def place(client, auth, confirmation_id, **fields):
    return await client.post(
        "/api/orders", headers=auth, json={"confirmation_id": confirmation_id, **fields}
    )


async def age_order(sessions, order_id, age):
    async with sessions.begin() as session:
        await session.execute(
            update(Order)
            .where(Order.id == UUID(order_id))
            .values(created_at=func.clock_timestamp() - age)
        )
