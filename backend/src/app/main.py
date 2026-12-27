import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import cast

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastmcp.utilities.lifespan import combine_lifespans
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

from app.api import auth, cart, catalogue, eval, orders
from app.core.config import AppSettings, HttpSettings
from app.core.database import create_engine, create_session_factory
from app.core.runtime import Runtime
from app.mcp.server import RequireBearer, create_mcp
from app.services.catalogue_service import load_catalogue
from app.services.errors import ServiceError


class _MCPMountPath:
    """Accept the MCP endpoint without Starlette's trailing-slash redirect."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            root = scope.get("root_path", "").rstrip("/")
            path = scope["path"]
            if path in ("/mcp", f"{root}/mcp"):
                scope = {**scope, "path": path + "/"}
                if scope.get("raw_path") is not None:
                    scope["raw_path"] += b"/"
        await self.app(scope, receive, send)


async def _service_error(request: Request, error: ServiceError) -> JSONResponse:
    return JSONResponse(
        {"detail": error.as_dict()},
        status_code=error.status_code,
        headers={"WWW-Authenticate": "Bearer"} if error.status_code == 401 else None,
    )


async def _validation_error(
    request: Request, error: RequestValidationError
) -> JSONResponse:
    details = [
        {key: item[key] for key in ("loc", "msg", "type")} for item in error.errors()
    ]
    return JSONResponse({"detail": details}, status_code=422)


async def _health(request: Request) -> JSONResponse:
    runtime = cast(Runtime | None, getattr(request.state, "twiggy", None))
    database_ok = False
    cache_ok = runtime is not None and bool(runtime.catalogue.restaurants)
    if runtime is not None:
        try:
            async with asyncio.timeout(2), runtime.sessions() as session:
                database_ok = await session.scalar(text("SELECT 1")) == 1
        except (SQLAlchemyError, OSError, TimeoutError):
            database_ok = False
    ready = database_ok and cache_ok
    return JSONResponse(
        {
            "status": "ok" if ready else "unavailable",
            "database": "ok" if database_ok else "unavailable",
            "catalogue": "ready" if cache_ok else "not_ready",
        },
        status_code=200 if ready else 503,
    )


def create_app(settings: AppSettings | None = None) -> FastAPI:
    http = settings if settings is not None else HttpSettings()

    @asynccontextmanager
    async def backend_lifespan(app: FastAPI) -> AsyncIterator[dict[str, Runtime]]:
        config = (
            settings if settings is not None else await asyncio.to_thread(AppSettings)
        )
        engine = create_engine(config)
        try:
            sessions = create_session_factory(engine)
            cache = await load_catalogue(sessions)
            yield {"twiggy": Runtime(config, sessions, cache)}
        finally:
            await engine.dispose()

    mcp = create_mcp()
    mcp_app = mcp.http_app(
        path="/",
        transport="streamable-http",
        stateless_http=True,
        json_response=True,
        middleware=[Middleware(RequireBearer)],
        host_origin_protection=True,
        allowed_hosts=http.mcp_allowed_hosts,
        allowed_origins=http.cors_origins,
    )
    app = FastAPI(
        title="Twiggy",
        lifespan=combine_lifespans(backend_lifespan, mcp_app.lifespan),
    )
    app.add_exception_handler(ServiceError, _service_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_api_route("/health", _health, methods=["GET"], tags=["health"])
    for router in (
        auth.router,
        eval.router,
        catalogue.router,
        cart.router,
        orders.router,
    ):
        app.include_router(router)
    app.mount("/mcp", mcp_app)
    app.add_middleware(_MCPMountPath)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=http.cors_origins,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "mcp-session-id",
            "mcp-protocol-version",
            "Last-Event-ID",
        ],
        expose_headers=["mcp-session-id", "mcp-protocol-version"],
    )
    return app


app = create_app()
