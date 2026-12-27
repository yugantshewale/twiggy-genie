import asyncio
import os
import re
import sys
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import AppSettings
from app.core.database import create_engine, create_session_factory
from scripts.seed import DEFAULT_DATA_DIR, seed
from tests.helpers import (
    EVAL_PROFILE,
    json_response,
    maintenance_database_url,
    server_env,
)

BACKEND = Path(__file__).resolve().parents[1]


async def migrate(settings: AppSettings) -> None:
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        "alembic",
        "upgrade",
        "head",
        cwd=BACKEND,
        env=server_env(settings),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    try:
        async with asyncio.timeout(30):
            output, _ = await process.communicate()
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    assert process.returncode == 0, output.decode()


@pytest_asyncio.fixture(scope="session", loop_scope="session")
async def postgres():
    """Migrate and seed a random database; never write to the maintenance database."""
    maintenance_dsn = os.environ.get("TWIGGY_TEST_DATABASE_URL")
    if not maintenance_dsn:
        pytest.skip("Set TWIGGY_TEST_DATABASE_URL to enable live PostgreSQL tests")
    maintenance_url = maintenance_database_url(maintenance_dsn)
    database = f"twiggy_test_{uuid4().hex}"
    database_url = maintenance_url.set(database=database).render_as_string(
        hide_password=False
    )
    settings = AppSettings(
        _env_file=None,
        database_url=database_url,
        jwt_secret="tests-only-signing-secret-01234567890123456789",
        jwt_ttl_minutes=60,
    )
    admin = create_async_engine(
        maintenance_url,
        isolation_level="AUTOCOMMIT",
        poolclass=NullPool,
        hide_parameters=True,
    )
    try:
        async with admin.connect() as maintenance:
            await maintenance.execute(text(f'CREATE DATABASE "{database}"'))
            try:
                await migrate(settings)
                assert await seed(DEFAULT_DATA_DIR, settings) == (120, 3_000)
                yield settings
            finally:
                await maintenance.execute(text(f'DROP DATABASE "{database}"'))
    finally:
        await admin.dispose()


@pytest_asyncio.fixture(scope="session", loop_scope="session")
async def server_url(postgres):
    server = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        "0",
        "--no-access-log",
        "--no-use-colors",
        "--timeout-graceful-shutdown",
        "5",
        cwd=BACKEND,
        env=server_env(postgres),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    assert server.stdout is not None
    try:
        messages = []
        async with asyncio.timeout(20):
            while line := await server.stdout.readline():
                messages.append(line.decode())
                match = re.search(
                    rb"Uvicorn running on (http://127\.0\.0\.1:\d+)", line
                )
                if match:
                    break
            else:
                pytest.fail("Uvicorn failed to start:\n" + "".join(messages))
        yield match[1].decode()
    finally:
        if server.returncode is None:
            server.terminate()
        try:
            async with asyncio.timeout(10):
                await server.communicate()
        except TimeoutError:
            server.kill()
            await server.wait()
            pytest.fail("Uvicorn failed to shut down")


@pytest_asyncio.fixture
async def client(server_url):
    async with httpx.AsyncClient(
        base_url=server_url, timeout=10, follow_redirects=False
    ) as http:
        yield http


@pytest_asyncio.fixture
async def sessions(postgres):
    engine = create_engine(postgres)
    try:
        yield create_session_factory(engine)
    finally:
        await engine.dispose()


@pytest.fixture
def eval_user(client):
    async def create(**overrides) -> dict[str, str]:
        token = json_response(
            await client.post("/api/eval/token", json={**EVAL_PROFILE, **overrides})
        )["token"]
        return {"Authorization": f"Bearer {token}"}

    return create
