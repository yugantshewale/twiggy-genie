"""Load the Twiggy Genie JSON catalogue into PostgreSQL."""

import argparse
import asyncio
from pathlib import Path
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError
from sqlalchemy import Table, or_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.database import create_engine, create_session_factory
from app.models import Dish, Restaurant, VegType

DEFAULT_DATA_DIR = Path(__file__).resolve().parents[2] / "data" / "twiggy_genie_v1"
SourceId = Annotated[str, Field(min_length=1, max_length=32)]
Rating = Annotated[float, Field(ge=0, le=5)]


class RestaurantRow(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    id: SourceId
    name: str
    city: str
    cuisine: str
    description: str
    lat: Annotated[float, Field(ge=-90, le=90)]
    lng: Annotated[float, Field(ge=-180, le=180)]
    rating: Rating
    open_hours: Annotated[
        str,
        Field(
            pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]-(?:[01][0-9]|2[0-3]):[0-5][0-9]$"
        ),
    ]
    is_open: bool
    price_band: Annotated[int, Field(ge=1, le=4)]


class DishRow(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    id: SourceId
    restaurant_id: SourceId
    name: str
    veg_type: VegType
    jain_friendly: bool
    spice_level: Annotated[int, Field(ge=0, le=5)]
    allergens: list[str]
    price: Annotated[int, Field(ge=0)]
    prep_minutes: Annotated[int, Field(ge=0)]
    rating: Rating


def read_catalogue(data_dir: Path) -> tuple[list[RestaurantRow], list[DishRow]]:
    restaurants = TypeAdapter(list[RestaurantRow]).validate_json(
        (data_dir / "restaurants.json").read_bytes()
    )
    dishes = TypeAdapter(list[DishRow]).validate_json(
        (data_dir / "dishes.json").read_bytes()
    )

    restaurant_ids = {restaurant.id for restaurant in restaurants}
    if not restaurants or not dishes:
        raise ValueError("Both catalogue files must contain records")
    if len(restaurant_ids) != len(restaurants) or len(
        {dish.id for dish in dishes}
    ) != len(dishes):
        raise ValueError("Catalogue contains duplicate IDs")
    if any(dish.restaurant_id not in restaurant_ids for dish in dishes):
        raise ValueError("A dish references a restaurant missing from restaurants.json")

    return restaurants, dishes


async def upsert_rows(
    session: AsyncSession, table: Table, rows: list[dict[str, Any]]
) -> None:
    rows.sort(key=lambda row: row["id"])
    columns = [name for name in rows[0] if name != "id"]
    for offset in range(0, len(rows), 1000):
        statement = insert(table).values(rows[offset : offset + 1000])
        incoming = {name: statement.excluded[name] for name in columns}
        await session.execute(
            statement.on_conflict_do_update(
                index_elements=[table.c.id],
                set_=incoming,
                where=or_(
                    *(
                        table.c[name].is_distinct_from(incoming[name])
                        for name in columns
                    )
                ),
            )
        )


async def seed(data_dir: Path, settings: Settings) -> tuple[int, int]:
    restaurants, dishes = await asyncio.to_thread(read_catalogue, data_dir)
    engine = create_engine(settings)
    try:
        async with create_session_factory(engine).begin() as session:
            await upsert_rows(
                session, Restaurant.__table__, [row.model_dump() for row in restaurants]
            )
            await upsert_rows(
                session, Dish.__table__, [row.model_dump() for row in dishes]
            )
    finally:
        await engine.dispose()
    return len(restaurants), len(dishes)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    args = parser.parse_args()

    try:
        restaurants, dishes = asyncio.run(seed(args.data_dir, Settings()))
    except ValidationError as exc:
        parser.exit(1, f"Seed validation failed: {exc.errors(include_input=False)}\n")
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Seed failed: {exc}\n")
    print(f"Seeded {restaurants:,} restaurants and {dishes:,} dishes.")


if __name__ == "__main__":
    main()
