from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import CachedCatalogue, CurrentProfile
from app.schemas import (
    CatalogueId,
    MenuFilters,
    MenuResult,
    SearchFilters,
    SearchResult,
)
from app.services import catalogue_service

router = APIRouter(prefix="/api/restaurants", tags=["catalogue"])


@router.get("")
async def search_restaurants(
    filters: Annotated[SearchFilters, Query()],
    catalogue: CachedCatalogue,
    profile: CurrentProfile,
) -> SearchResult:
    return catalogue_service.search_restaurants(catalogue, profile, filters)


@router.get("/{restaurant_id}/menu")
async def get_menu(
    restaurant_id: CatalogueId,
    filters: Annotated[MenuFilters, Query()],
    catalogue: CachedCatalogue,
    profile: CurrentProfile,
) -> MenuResult:
    return catalogue_service.get_menu(catalogue, profile, restaurant_id, filters)
