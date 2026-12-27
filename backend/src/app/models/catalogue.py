from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    Enum,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    true,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class VegType(StrEnum):
    veg = "veg"
    egg = "egg"
    nonveg = "nonveg"


class Restaurant(Base):
    __tablename__ = "restaurants"
    __table_args__ = (
        CheckConstraint(
            "price_band BETWEEN 1 AND 4", name="restaurant_price_band_range"
        ),
        CheckConstraint("rating BETWEEN 0 AND 5", name="restaurant_rating_range"),
        CheckConstraint(
            "lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180",
            name="restaurant_coordinate_range",
        ),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String)
    city: Mapped[str] = mapped_column(String, index=True)
    cuisine: Mapped[str] = mapped_column(String)
    description: Mapped[str] = mapped_column(Text)
    lat: Mapped[float]
    lng: Mapped[float]
    rating: Mapped[float]
    open_hours: Mapped[str] = mapped_column(String(11))
    is_open: Mapped[bool]
    price_band: Mapped[int]


class Dish(Base):
    __tablename__ = "dishes"
    __table_args__ = (
        UniqueConstraint("id", "restaurant_id", name="uq_dishes_id_restaurant"),
        CheckConstraint(
            "price >= 0 AND prep_minutes >= 0", name="dish_nonnegative_values"
        ),
        CheckConstraint("rating BETWEEN 0 AND 5", name="dish_rating_range"),
        CheckConstraint("spice_level BETWEEN 0 AND 5", name="dish_spice_range"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    restaurant_id: Mapped[str] = mapped_column(ForeignKey("restaurants.id"), index=True)
    name: Mapped[str] = mapped_column(String)
    description: Mapped[str | None] = mapped_column(Text)
    veg_type: Mapped[VegType] = mapped_column(Enum(VegType, name="veg_type"))
    jain_friendly: Mapped[bool]
    spice_level: Mapped[int]
    allergens: Mapped[list[str]] = mapped_column(ARRAY(String))
    price: Mapped[int]
    prep_minutes: Mapped[int]
    rating: Mapped[float]
    available: Mapped[bool] = mapped_column(server_default=true())
