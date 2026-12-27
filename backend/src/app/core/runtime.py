from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import AppSettings
from app.services.catalogue_service import Catalogue


@dataclass(frozen=True, slots=True)
class Runtime:
    settings: AppSettings
    sessions: async_sessionmaker[AsyncSession]
    catalogue: Catalogue
