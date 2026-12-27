from datetime import datetime, time
from typing import Annotated, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    SecretStr,
    StringConstraints,
    model_validator,
)

from app.models import Diet, OrderStatus, VegType
from app.services.dish_metadata import DishCategory, DishFlavor


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Output(BaseModel):
    model_config = ConfigDict(
        extra="forbid", strict=True, revalidate_instances="always"
    )


Text = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^\x00]+$"
    ),
]
CatalogueId = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=32, pattern=r"^[^\x00]+$"
    ),
]
Allergens = Annotated[
    list[
        Annotated[
            str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)
        ]
    ],
    Field(max_length=32),
]
Budget = Annotated[int, Field(strict=True, gt=0, le=2_147_483_647)]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]
Address = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=500, pattern=r"^[^\x00]+$"
    ),
]
Password = Annotated[SecretStr, Field(min_length=8, max_length=128)]


class EvaluationRequest(Input):
    diet: Diet
    allergens: Allergens
    city: Text
    budget: Budget


class LoginRequest(Input):
    email: EmailStr
    password: Annotated[SecretStr, Field(min_length=1, max_length=128)]


class ProfilePatch(Input):
    name: Text | None = None
    city: Text | None = None
    address: Address | None = None
    lat: Latitude | None = None
    lng: Longitude | None = None
    diet: Diet | None = None
    allergens: Allergens | None = None
    default_budget: Budget | None = None

    @model_validator(mode="after")
    def validate_patch(self) -> Self:
        if any(
            getattr(self, key) is None for key in self.model_fields_set - {"address"}
        ):
            raise ValueError("Only address can be null.")
        if (self.lat is None) != (self.lng is None):
            raise ValueError("Latitude and longitude must be supplied together.")
        return self


class SignupRequest(ProfilePatch):
    email: EmailStr
    password: Password
    name: Text
    city: Text
    diet: Diet = Diet.nonveg
    allergens: Allergens = Field(default_factory=list)
    default_budget: Budget = 500


class SignupCodeRequest(Input):
    email: EmailStr


class SignupCodeResponse(Output):
    challenge_id: UUID
    email: str


class VerifiedSignupRequest(SignupRequest):
    challenge_id: UUID
    code: Annotated[
        str, StringConstraints(pattern=r"^[0-9]{6}$", min_length=6, max_length=6)
    ]


class TokenResponse(BaseModel):
    token: str


class Profile(BaseModel):
    model_config = ConfigDict(from_attributes=True, frozen=True)

    id: UUID
    email: str | None
    name: str
    city: str
    address: str | None
    lat: float
    lng: float
    diet: Diet
    allergens: tuple[str, ...]
    default_budget: int
    created_at: datetime


class MenuFilters(Input):
    query: Text | None = None
    category: DishCategory | None = None
    flavor: DishFlavor | None = None
    diet: Diet | None = None
    veg_type: VegType | None = Field(
        default=None,
        description="Exact dish category. Use nonveg for meat or fish only; diet is a compatibility filter.",
    )
    exclude_allergens: Allergens = Field(default_factory=list)
    min_price: Annotated[int, Field(ge=0)] = 0
    max_price: Annotated[int, Field(ge=0)] | None = None
    max_eta_minutes: Annotated[int, Field(ge=0)] | None = None
    min_spice_level: Annotated[int, Field(ge=0, le=5)] = 0
    max_spice_level: Annotated[int, Field(ge=0, le=5)] | None = None
    limit: Annotated[int, Field(ge=1, le=100)] = 25

    @model_validator(mode="after")
    def validate_ranges(self) -> Self:
        if self.max_price is not None and self.max_price < self.min_price:
            raise ValueError("max_price must be at least min_price.")
        if (
            self.max_spice_level is not None
            and self.max_spice_level < self.min_spice_level
        ):
            raise ValueError("max_spice_level must be at least min_spice_level.")
        return self


class SearchFilters(MenuFilters):
    city: Text | None = None
    cuisine: Text | None = None
    min_rating: Annotated[float, Field(ge=0, le=5)] = 0
    open_only: bool = True
    open_at: time | None = None
    budget: Annotated[int, Field(gt=0, le=2_147_483_647)] | None = None
    include_milder_alternatives: bool = Field(
        default=False,
        description="Return distinct spicy and milder savoury dishes in separate groups.",
    )
    limit: Annotated[int, Field(ge=1, le=30)] = 8

    @model_validator(mode="after")
    def validate_open_at(self) -> Self:
        if self.open_at is not None and self.open_at.tzinfo is not None:
            raise ValueError("open_at must be a local city time without an offset.")
        return self


class DishSummary(Output):
    id: str
    name: str
    category: DishCategory | None = None
    flavor_tags: tuple[DishFlavor, ...] = ()
    price: int
    eta_minutes: int | None = None
    veg_type: VegType
    jain_friendly: bool
    spice_level: int
    allergens: tuple[str, ...]
    description: str | None = None


class RestaurantSummary(Output):
    id: str
    name: str
    city: str
    cuisine: str
    rating: float
    is_open: bool
    deliverable: bool
    open_hours: str
    eta_minutes: int | None = None
    description: str | None = None


class RestaurantMatch(RestaurantSummary):
    dishes: list[DishSummary]


class SearchResult(Output):
    restaurants: list[RestaurantMatch]
    milder_alternatives: list[RestaurantMatch] = Field(
        default_factory=list, exclude_if=lambda matches: not matches
    )


class MenuResult(Output):
    restaurant: RestaurantSummary
    dishes: list[DishSummary]


Quantity = Annotated[int, Field(strict=True, ge=1, le=99)]


class AddCartItem(Input):
    dish_id: CatalogueId
    quantity: Quantity = 1
    reset_cart: Annotated[bool, Field(strict=True)] = False


class SetCartItem(Input):
    dish_id: CatalogueId
    quantity: Annotated[int, Field(strict=True, ge=0, le=99)]


class CartLine(Output):
    dish_id: str
    name: str
    quantity: int
    unit_price: int
    line_total: int


class CartView(Output):
    restaurant_id: str | None = None
    items: list[CartLine] = Field(default_factory=list)
    subtotal: int = 0
    delivery_fee: int = 0
    total_amount: int = 0


class OrderPreview(CartView):
    restaurant_id: str
    confirmation_id: UUID
    requires_high_value_confirm: bool
    expires_at: datetime
    eta_minutes: int


class PlaceOrder(Input):
    confirmation_id: UUID
    high_value_confirmed: Annotated[bool, Field(strict=True)] = False


class OrderView(CartView):
    restaurant_id: str
    id: UUID
    status: OrderStatus
    eta_minutes: int
    created_at: datetime
    updated_at: datetime


class OrderPage(Input):
    limit: Annotated[int, Field(ge=1, le=100)] = 25
    offset: Annotated[int, Field(ge=0, le=2_147_483_647)] = 0
