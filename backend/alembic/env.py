import asyncio
from logging import INFO, basicConfig

from alembic import context
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

import app.models  # noqa: F401 — register all tables in Base.metadata
from app.core.config import Settings
from app.core.database import Base

basicConfig(level=INFO, format="%(levelname)s [%(name)s] %(message)s")


def run_offline(url: str) -> None:
    context.configure(url=url, target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        compare_server_default=True,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_online(url: str) -> None:
    engine = create_async_engine(url, poolclass=NullPool)
    try:
        async with engine.connect() as connection:
            await connection.run_sync(run_migrations)
    finally:
        await engine.dispose()


database_url = Settings().database_url.get_secret_value()
if context.is_offline_mode():
    run_offline(database_url)
else:
    asyncio.run(run_online(database_url))
