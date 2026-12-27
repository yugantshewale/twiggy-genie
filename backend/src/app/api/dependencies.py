from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import AppSettings
from app.schemas import Profile
from app.services.auth_service import authenticate
from app.services.catalogue_service import Catalogue


async def get_sessions(request: Request) -> async_sessionmaker[AsyncSession]:
    return request.state.twiggy.sessions


async def get_settings(request: Request) -> AppSettings:
    return request.state.twiggy.settings


async def get_catalogue(request: Request) -> Catalogue:
    return request.state.twiggy.catalogue


Sessions = Annotated[async_sessionmaker[AsyncSession], Depends(get_sessions)]
Settings = Annotated[AppSettings, Depends(get_settings)]
CachedCatalogue = Annotated[Catalogue, Depends(get_catalogue)]
BearerCredentials = Annotated[
    HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))
]


async def current_profile(
    sessions: Sessions, settings: Settings, credentials: BearerCredentials
) -> Profile:
    header = (
        f"{credentials.scheme} {credentials.credentials}"
        if credentials is not None
        else None
    )
    return await authenticate(sessions, settings, header)


CurrentProfile = Annotated[Profile, Depends(current_profile)]
