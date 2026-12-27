import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import time
from math import asin, ceil, cos, radians, sin, sqrt

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Diet, Dish, Restaurant, VegType
from app.schemas import (
    DishSummary,
    MenuFilters,
    MenuResult,
    Profile,
    RestaurantMatch,
    RestaurantSummary,
    SearchFilters,
    SearchResult,
)
from app.services.auth_service import resolve_city
from app.services.dish_metadata import DishCategory, DishFlavor, dish_metadata
from app.services.errors import ServiceError
from app.services.guardrails import (
    diet_allows,
    dish_allergens,
    normalize_allergens,
    sanitize_description,
)

DELIVERY_FEE = 30
_EARTH_RADIUS_KM = 6371.0
_TRAVEL_SPEED_KMH = 20

_TOKEN_RE = re.compile(r"[a-z0-9]+")
_STOPWORDS = frozenset(
    {
        "a", "an", "and", "for", "from", "good", "i", "in", "kuch",
        "me", "near", "of", "on", "or", "order", "please", "some",
        "something", "the", "to", "want", "with",
    }
)

# Maps Indian/Hinglish intents, meal times, and common spelling variants
# to dish terms without touching PostgreSQL or weakening safety filters.
_QUERY_EXPANSIONS: dict[str, tuple[str, ...]] = {
    "nashta": (
        "breakfast", "upma", "rava", "rawa", "poha", "pohe", "idli", "dosa",
        "paratha", "vada", "uttapam", "chilla", "appam", "pongal", "puri",
        "poori", "omelette", "sandwich", "dhokla", "bun maska", "sheera",
    ),
    "nasta": (
        "breakfast", "upma", "rava", "rawa", "poha", "pohe", "idli", "dosa",
        "paratha", "vada", "uttapam", "chilla", "appam", "pongal", "puri",
        "poori", "omelette", "sandwich", "dhokla",
    ),
    "breakfast": (
        "breakfast", "upma", "rava", "rawa", "poha", "pohe", "idli", "dosa",
        "paratha", "vada", "uttapam", "chilla", "appam", "pongal", "puri",
        "poori", "omelette", "sandwich", "dhokla", "pancake", "toast",
    ),
    "tiffin": (
        "idli", "dosa", "upma", "rava", "vada", "uttapam", "pongal", "poha", "appam",
    ),
    "snack": (
        "samosa", "pakoda", "pakora", "bhaji", "chaat", "bhel", "kachori",
        "vada", "puff", "fries", "cutlet", "tikki", "dhokla", "momos",
        "sandwich", "roll", "pav", "upma", "poha",
    ),
    "snacks": (
        "samosa", "pakoda", "pakora", "bhaji", "chaat", "bhel", "kachori",
        "vada", "puff", "fries", "cutlet", "tikki", "dhokla", "momos",
        "sandwich", "roll", "pav", "upma", "poha",
    ),
    "lunch": (
        "thali", "biryani", "curry", "masala", "dal", "paneer", "roti",
        "naan", "rice", "pulao", "khichdi", "bowl", "combo", "paratha",
    ),
    "dinner": (
        "thali", "biryani", "curry", "masala", "dal", "paneer", "roti",
        "naan", "rice", "pulao", "khichdi", "bowl", "combo", "noodles",
    ),
    "light": (
        "salad", "soup", "idli", "upma", "poha", "khichdi", "steamed",
        "grilled", "curd rice", "dhokla", "uttapam", "wrap", "bowl",
    ),
    "halka": ("idli", "upma", "poha", "khichdi", "soup", "salad", "curd rice", "dhokla"),
    "healthy": ("salad", "soup", "idli", "upma", "poha", "khichdi", "grilled", "steamed", "bowl"),
    "comfort": ("khichdi", "dal", "rajma", "kadhi", "curd rice", "paratha", "thali", "pulao", "biryani"),
    "homely": ("khichdi", "dal", "rajma", "kadhi", "curd rice", "roti", "paratha", "thali"),
    "ghar": ("khichdi", "dal", "rajma", "kadhi", "curd rice", "roti", "paratha", "thali"),
    "meetha": (
        "sweet", "dessert", "gulab jamun", "rasmalai", "halwa", "kheer",
        "payasam", "custard", "brownie", "cake", "ice cream", "kulfi", "jalebi",
    ),
    "mithai": ("gulab jamun", "rasmalai", "halwa", "kheer", "jalebi", "laddu", "barfi", "kulfi"),
    "sweet": ("sweet", "dessert", "gulab jamun", "rasmalai", "halwa", "kheer", "custard", "cake", "brownie"),
    "teekha": ("spicy", "schezwan", "peri peri", "kolhapuri", "chettinad", "andhra", "chilli", "mirchi", "guntur"),
    "chatpata": ("chaat", "bhel", "sev", "pani puri", "tikki", "masala", "tangy", "chilli"),
    "drink": ("lassi", "chaas", "buttermilk", "chai", "coffee", "shake", "juice", "mojito", "cooler", "iced tea"),
    "drinks": ("lassi", "chaas", "buttermilk", "chai", "coffee", "shake", "juice", "mojito", "cooler", "iced tea"),
    "thanda": ("lassi", "chaas", "shake", "cold coffee", "mojito", "cooler", "iced tea", "ice cream", "kulfi"),
    # Common spelling variants
    "rawa": ("rava", "sooji", "suji", "semolina"),
    "rava": ("rawa", "sooji", "suji", "semolina"),
    "sooji": ("rava", "rawa", "suji"),
    "suji": ("rava", "rawa", "sooji"),
    "poha": ("pohe", "kanda poha"),
    "pohe": ("poha", "kanda poha"),
    "pakora": ("pakoda", "bhaji", "bhajji"),
    "pakoda": ("pakora", "bhaji", "bhajji"),
    "puri": ("poori",),
    "poori": ("puri",),
    "parota": ("paratha", "parotta"),
    "parotta": ("paratha", "parota"),
    "paratha": ("parotta", "parota"),
    "omlette": ("omelette", "omlet"),
    "omlet": ("omelette", "omlette"),
    "biriyani": ("biryani",),
    "biryani": ("biriyani",),
    "chilli": ("chili",),
    "chili": ("chilli",),
}

_MEAL_CONCEPTS = frozenset({"nashta", "nasta", "breakfast", "tiffin", "lunch", "dinner"})


def haversine_travel_minutes(
    lat: float, lng: float, dest_lat: float, dest_lng: float
) -> int:
    origin_lat, target_lat = radians(lat), radians(dest_lat)
    half_delta_lat = (target_lat - origin_lat) / 2
    half_delta_lng = radians(dest_lng - lng) / 2
    half_chord = (
        sin(half_delta_lat) ** 2
        + cos(origin_lat) * cos(target_lat) * sin(half_delta_lng) ** 2
    )
    distance_km = 2 * _EARTH_RADIUS_KM * asin(sqrt(min(1.0, half_chord)))
    return ceil(distance_km * 60 / _TRAVEL_SPEED_KMH)

def _check_diet_conflict(profile: Profile, filters: MenuFilters) -> None:
    requested_veg = filters.veg_type
    if requested_veg is not None:
        if requested_veg == VegType.nonveg and profile.diet != Diet.nonveg:
            raise ServiceError(
                "diet_conflict",
                f"Your profile diet is '{profile.diet.value}', which strictly blocks non-veg dishes. Update your profile diet to browse non-veg food.",
                422,
            )
        if requested_veg == VegType.egg and profile.diet in (Diet.veg, Diet.jain):
            raise ServiceError(
                "diet_conflict",
                f"Your profile diet is '{profile.diet.value}', which strictly blocks egg dishes. Update your profile diet to browse egg dishes.",
                422,
            )
    if filters.diet is not None:
        allowed_rank = {Diet.jain: 0, Diet.veg: 1, Diet.eggetarian: 2, Diet.nonveg: 3}
        if allowed_rank[filters.diet] > allowed_rank[profile.diet]:
            raise ServiceError(
                "diet_conflict",
                f"Your profile diet is '{profile.diet.value}' and cannot search broader '{filters.diet.value}' dishes.",
                422,
            )

def _tokenize(text: str) -> tuple[str, ...]:
    raw = tuple(_TOKEN_RE.findall(text.casefold()))
    filtered = tuple(tok for tok in raw if tok not in _STOPWORDS)
    return filtered or raw


def _expand_query(query: str) -> tuple[tuple[str, ...], frozenset[str], bool]:
    if not query:
        return (), frozenset(), False
    tokens = _tokenize(query)
    expanded: set[str] = set()
    is_meal = query in _MEAL_CONCEPTS
    if query in _QUERY_EXPANSIONS:
        expanded.update(_QUERY_EXPANSIONS[query])
    for tok in tokens:
        if tok in _MEAL_CONCEPTS:
            is_meal = True
        if tok in _QUERY_EXPANSIONS:
            expanded.update(_QUERY_EXPANSIONS[tok])
    return tokens, frozenset(expanded), is_meal


@dataclass(frozen=True, slots=True)
class _Dish:
    id: str
    name: str
    description: str | None
    searchable: tuple[str, ...]
    category: DishCategory | None
    flavor_tags: tuple[DishFlavor, ...]
    price: int
    prep_minutes: int
    rating: float
    veg_type: VegType
    jain_friendly: bool
    spice_level: int
    allergens: tuple[str, ...]
    allergen_set: frozenset[str]

    def summary(self, travel: int | None) -> DishSummary:
        return DishSummary(
            id=self.id,
            name=self.name,
            category=self.category,
            flavor_tags=self.flavor_tags,
            price=self.price,
            eta_minutes=self.prep_minutes + travel if travel is not None else None,
            veg_type=self.veg_type,
            jain_friendly=self.jain_friendly,
            spice_level=self.spice_level,
            allergens=self.allergens,
            description=self.description,
        )


@dataclass(frozen=True, slots=True)
class _Restaurant:
    id: str
    name: str
    city: str
    cuisine: str
    description: str | None
    searchable: str
    rating: float
    lat: float
    lng: float
    is_open: bool
    open_hours: str
    opens: time
    closes: time
    fastest_prep: int

    def scheduled_at(self, local_time: time) -> bool:
        if self.opens < self.closes:
            return self.opens <= local_time < self.closes
        return local_time >= self.opens or local_time < self.closes

    def travel_minutes(self, profile: Profile) -> int | None:
        if self.city != profile.city:
            return None
        return haversine_travel_minutes(profile.lat, profile.lng, self.lat, self.lng)

    def summary(self, eta: int | None) -> RestaurantSummary:
        return RestaurantSummary(
            id=self.id,
            name=self.name,
            city=self.city,
            cuisine=self.cuisine,
            description=self.description,
            rating=self.rating,
            is_open=self.is_open,
            deliverable=self.is_open and eta is not None,
            open_hours=self.open_hours,
            eta_minutes=eta,
        )


@dataclass(frozen=True, slots=True)
class Catalogue:
    restaurants: dict[str, _Restaurant]
    by_city: dict[str, tuple[_Restaurant, ...]]
    menus: dict[tuple[str, Diet], tuple[_Dish, ...]]


async def load_catalogue(sessions: async_sessionmaker[AsyncSession]) -> Catalogue:
    async with sessions() as session:
        await session.connection(
            execution_options={"isolation_level": "REPEATABLE READ"}
        )
        restaurants = (await session.scalars(select(Restaurant))).all()
        dishes = (await session.scalars(select(Dish))).all()
    if not restaurants or not dishes:
        raise RuntimeError(
            "The Twiggy catalogue is empty. Migrate and seed PostgreSQL first."
        )

    by_restaurant: dict[str, list[_Dish]] = defaultdict(list)
    for dish in dishes:
        if not dish.available:
            continue
        name = sanitize_description(dish.name, limit=100) or "Dish"
        category, flavors, aliases = dish_metadata(name)
        allergens = dish_allergens(dish.veg_type, dish.allergens, name=dish.name)
        by_restaurant[dish.restaurant_id].append(
            _Dish(
                id=dish.id,
                name=name,
                description=sanitize_description(dish.description) or None,
                searchable=(" ".join(name.casefold().split()), *aliases),
                category=category,
                flavor_tags=flavors,
                price=dish.price,
                prep_minutes=dish.prep_minutes,
                rating=dish.rating,
                veg_type=dish.veg_type,
                jain_friendly=dish.jain_friendly,
                spice_level=dish.spice_level,
                allergens=tuple(sorted(allergens)),
                allergen_set=allergens,
            )
        )

    by_id: dict[str, _Restaurant] = {}
    by_city: dict[str, list[_Restaurant]] = defaultdict(list)
    menus: dict[tuple[str, Diet], tuple[_Dish, ...]] = {}
    for row in restaurants:
        menu = sorted(
            by_restaurant[row.id], key=lambda dish: (-dish.rating, dish.price, dish.id)
        )
        for diet in Diet:
            menus[row.id, diet] = tuple(
                dish
                for dish in menu
                if diet_allows(diet, dish.veg_type, dish.jain_friendly)
            )
        name = sanitize_description(row.name, limit=100) or "Restaurant"
        cuisine = sanitize_description(row.cuisine, limit=80)
        opens, closes = row.open_hours.split("-", maxsplit=1)
        record = _Restaurant(
            id=row.id,
            name=name,
            city=row.city,
            cuisine=cuisine,
            rating=row.rating,
            description=sanitize_description(row.description) or None,
            searchable=f"{name} {cuisine}".casefold(),
            lat=row.lat,
            lng=row.lng,
            is_open=row.is_open,
            open_hours=row.open_hours,
            opens=time.fromisoformat(opens),
            closes=time.fromisoformat(closes),
            fastest_prep=min((dish.prep_minutes for dish in menu), default=0),
        )
        by_id[row.id] = record
        by_city[row.city].append(record)
    return Catalogue(
        by_id,
        {
            city: tuple(sorted(rows, key=lambda row: (-row.rating, row.id)))
            for city, rows in by_city.items()
        },
        menus,
    )


def _score_dish(
    dish: _Dish,
    query: str,
    tokens: tuple[str, ...],
    expanded: frozenset[str],
    restaurant_cuisine: str = "",
) -> int:
    if not query:
        return 0
    terms = " ".join(dish.searchable)
    desc = (dish.description or "").casefold()
    meta = f"{restaurant_cuisine} {dish.category or ''} {' '.join(dish.flavor_tags)}".casefold()

    score = 0
    # 1. Exact or substring match against dish name & aliases
    if any(term == query for term in dish.searchable):
        score += 60
    elif any(query in term for term in dish.searchable):
        score += 40
    elif query in desc:
        score += 18

    # 2. Token-by-token match (handles multi-word queries + spelling swaps like "rawa upma")
    matched_tokens = 0
    for tok in tokens:
        variants = (tok, *_QUERY_EXPANSIONS.get(tok, ()))
        if any(v in terms for v in variants):
            matched_tokens += 1
            score += 18
        elif any(v in desc for v in variants):
            matched_tokens += 1
            score += 8
        elif any(v in meta for v in variants):
            matched_tokens += 1
            score += 5

    # Bonus when every word in a multi-word query matched
    if len(tokens) > 1 and matched_tokens == len(tokens):
        score += 20

    # 3. Meal/concept expansion match (e.g. "nashta" -> upma, poha, idli, dosa)
    for term in expanded:
        if term in terms:
            score += 16
        elif term in desc:
            score += 6

    return score


def _matching_dishes(
    menu: tuple[_Dish, ...],
    filters: MenuFilters,
    allergens: frozenset[str],
    name_query: str,
    travel: int | None,
    max_price: int | None,
    limit: int,
    savoury: bool = False,
    restaurant_cuisine: str = "",
    restaurant_hit: bool = False,
) -> tuple[list[DishSummary], int]:
    tokens, expanded, _ = _expand_query(name_query)
    scored: list[tuple[int, _Dish]] = []
    fallback: list[_Dish] = []

    for dish in menu:
        if (
            allergens & dish.allergen_set
            or (savoury and "sweet" in dish.flavor_tags)
            or (filters.category is not None and dish.category != filters.category)
            or (filters.flavor is not None and filters.flavor not in dish.flavor_tags)
            or (filters.veg_type is not None and dish.veg_type != filters.veg_type)
            or (
                filters.diet is not None
                and not diet_allows(filters.diet, dish.veg_type, dish.jain_friendly)
            )
            or dish.price < filters.min_price
            or (max_price is not None and dish.price > max_price)
            or dish.spice_level < filters.min_spice_level
            or (
                filters.max_eta_minutes is not None
                and (
                    travel is None
                    or dish.prep_minutes + travel > filters.max_eta_minutes
                )
            )
            or (
                filters.max_spice_level is not None
                and dish.spice_level > filters.max_spice_level
            )
        ):
            continue

        if not name_query:
            scored.append((0, dish))
            continue

        score = _score_dish(dish, name_query, tokens, expanded, restaurant_cuisine)
        if score > 0:
            scored.append((score, dish))
        elif restaurant_hit:
            fallback.append(dish)

    # If the user searched a restaurant name (e.g. "Meghana"), return its top dishes
    if not scored and restaurant_hit:
        scored = [(1, dish) for dish in fallback]

    if not scored:
        return [], 0

    scored.sort(
        key=lambda pair: (
            -pair[0],
            -pair[1].rating,
            pair[1].prep_minutes,
            pair[1].price,
            pair[1].id,
        )
    )

    # Prefer distinct base dish names first so "(Regular)" and "(Large)" don't hog slots
    chosen: list[DishSummary] = []
    overflow: list[DishSummary] = []
    seen_bases: set[str] = set()
    for _, dish in scored:
        base = dish.name.partition(" (")[0].casefold()
        summary = dish.summary(travel)
        if base not in seen_bases:
            seen_bases.add(base)
            chosen.append(summary)
            if len(chosen) == limit:
                break
        else:
            overflow.append(summary)

    if len(chosen) < limit:
        chosen.extend(overflow[: limit - len(chosen)])

    return chosen, scored[0][0]


def search_restaurants(
    catalogue: Catalogue, profile: Profile, filters: SearchFilters
) -> SearchResult:
    _check_diet_conflict(profile, filters)
    city = resolve_city(filters.city)[0] if filters.city else profile.city
    allergens = normalize_allergens(profile.allergens) | normalize_allergens(
        filters.exclude_allergens
    )
    query = " ".join((filters.query or "").casefold().split())
    cuisine = (filters.cuisine or "").casefold()
    max_price = filters.max_price
    if filters.budget is not None or max_price is None:
        budget_cap = (filters.budget or profile.default_budget) - DELIVERY_FEE
        max_price = budget_cap if max_price is None else min(max_price, budget_cap)
    savoury = (
        filters.include_milder_alternatives
        and filters.min_spice_level > 0
        and filters.category != "dessert"
        and filters.flavor != "sweet"
    )
    _, _, is_meal_query = _expand_query(query)

    def collect(spice_filters: MenuFilters) -> list[RestaurantMatch]:
        ranked: list[tuple[int, float, int, str, RestaurantMatch]] = []
        for restaurant in catalogue.by_city.get(city, ()):
            restaurant_cuisine = restaurant.cuisine.casefold()
            if (
                (savoury and restaurant_cuisine == "desserts")
                or restaurant.rating < filters.min_rating
                or (filters.open_only and not restaurant.is_open)
                or (
                    filters.open_at is not None
                    and not restaurant.scheduled_at(filters.open_at)
                )
                or (cuisine and cuisine not in restaurant_cuisine)
            ):
                continue
            travel = restaurant.travel_minutes(profile)
            menu = catalogue.menus[restaurant.id, profile.diet]
            restaurant_hit = bool(query and query in restaurant.searchable)
            dishes, best_score = _matching_dishes(
                menu,
                spice_filters,
                allergens,
                query,
                travel,
                max_price,
                len(menu) if savoury else 3,
                savoury=savoury,
                restaurant_cuisine=restaurant_cuisine,
                restaurant_hit=restaurant_hit,
            )
            if not dishes:
                continue
            eta = min(
                (dish.eta_minutes for dish in dishes if dish.eta_minutes is not None),
                default=None,
            )
            match = RestaurantMatch(
                **restaurant.summary(eta).model_dump(), dishes=dishes
            )
            total_score = best_score + (10 if restaurant_hit else 0)
            ranked.append(
                (
                    total_score,
                    restaurant.rating,
                    -(eta if eta is not None else 999),
                    restaurant.id,
                    match,
                )
            )

        ranked.sort(key=lambda item: (-item[0], -item[1], -item[2], item[3]))
        matches = [item[4] for item in ranked]
        return matches if savoury else matches[: filters.limit]

    matches = collect(filters)
    # If a meal query like "nashta" got zero hits because the LLM guessed a narrow category,
    # retry once without category while keeping all safety, budget, ETA, and spice rules strict.
    if not matches and is_meal_query and filters.category is not None:
        matches = collect(filters.model_copy(update={"category": None}))

    if not savoury:
        return SearchResult(restaurants=matches)

    seen: set[str] = set()

    def distinct(restaurants: list[RestaurantMatch]) -> list[RestaurantMatch]:
        candidates = [
            (restaurant, dish)
            for restaurant in restaurants
            for dish in restaurant.dishes
        ]
        candidates.sort(
            key=lambda pair: (
                -pair[1].spice_level,
                pair[1].eta_minutes if pair[1].eta_minutes is not None else float("inf"),
            )
        )
        selected_restaurants: dict[str, RestaurantMatch] = {}
        for restaurant, dish in candidates:
            # The seed adds portion labels such as "(Regular)" to the dish name.
            name = dish.name.partition(" (")[0].casefold()
            if name in seen:
                continue
            selected = selected_restaurants.get(restaurant.id)
            if selected is None:
                if len(selected_restaurants) >= filters.limit:
                    continue
                selected_restaurants[restaurant.id] = restaurant.model_copy(
                    update={"dishes": [dish], "eta_minutes": dish.eta_minutes}
                )
            else:
                selected.dishes.append(dish)
                if dish.eta_minutes is not None and (
                    selected.eta_minutes is None or dish.eta_minutes < selected.eta_minutes
                ):
                    selected.eta_minutes = dish.eta_minutes
            seen.add(name)
        return list(selected_restaurants.values())

    milder = filters.model_copy(
        update={"min_spice_level": 0, "max_spice_level": filters.min_spice_level - 1}
    )
    return SearchResult(
        restaurants=distinct(matches),
        milder_alternatives=distinct(collect(milder)),
    )


def get_menu(
    catalogue: Catalogue, profile: Profile, restaurant_id: str, filters: MenuFilters
) -> MenuResult:
    restaurant = catalogue.restaurants.get(restaurant_id)
    if restaurant is None:
        raise ServiceError("restaurant_not_found", "Restaurant not found.", 404)
    _check_diet_conflict(profile, filters)
    allergens = normalize_allergens(profile.allergens) | normalize_allergens(
        filters.exclude_allergens
    )
    travel = restaurant.travel_minutes(profile)
    dishes, _ = _matching_dishes(
        catalogue.menus[restaurant.id, profile.diet],
        filters,
        allergens,
        " ".join((filters.query or "").casefold().split()),
        travel,
        filters.max_price,
        filters.limit,
        restaurant_cuisine=restaurant.cuisine.casefold(),
    )
    eta = min(
        (dish.eta_minutes for dish in dishes if dish.eta_minutes is not None),
        default=travel + restaurant.fastest_prep if travel is not None else None,
    )
    return MenuResult(restaurant=restaurant.summary(eta), dishes=dishes)
