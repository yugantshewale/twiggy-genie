"""Search hints for the supplied catalogue, shared by portion variants."""

from typing import Literal

DishCategory = Literal["main", "side", "snack", "dessert"]
DishFlavor = Literal["savoury", "sweet", "tangy"]

_GROUPS: dict[DishCategory, tuple[str, ...]] = {
    "main": (
        "aloo paratha", "butter chicken", "chettinad chicken", "chilli paneer",
        "chole bhature", "crab masala", "dal makhani", "egg biryani",
        "egg fried rice", "grilled chicken bowl", "hyderabadi chicken biryani",
        "idli sambar", "kadai paneer", "kung pao chicken", "lemon rice",
        "masala dosa", "millet khichdi", "mutton biryani", "mysore masala dosa",
        "paneer biryani", "paneer butter masala", "paneer tikka salad",
        "pav bhaji", "prawn curry", "quinoa salad", "rava upma", "rogan josh",
        "schezwan fried rice", "veg dum biryani", "veg hakka noodles", "veg thali",
    ),
    "side": ("fish fry", "jeera rice", "veg manchurian"),
    "snack": (
        "bhel puri", "chicken kathi roll", "dabeli", "medu vada", "pani puri",
        "sprouts chaat", "vada pav",
    ),
    "dessert": (
        "chocolate brownie", "fruit custard", "gulab jamun", "peanut chikki", "rasmalai",
    ),
}
_CATEGORY = {name: category for category, names in _GROUPS.items() for name in names}
_TANGY = {"lemon rice"}
_ALIASES = {
    "rava upma": ("rawa upma", "suji upma", "sooji upma"),
    "idli sambar": ("idli sambhar", "idly sambar"),
    "millet khichdi": ("millet khichri", "millet khichadi"),
    "veg hakka noodles": ("vegetable hakka noodles",),
    "rasmalai": ("ras malai",),
}


def dish_metadata(name: str) -> tuple[DishCategory | None, tuple[DishFlavor, ...], tuple[str, ...]]:
    base = name.casefold().partition(" (")[0]
    category = _CATEGORY.get(base)
    flavors: tuple[DishFlavor, ...] = ()
    if category == "dessert":
        flavors = ("sweet",)
    elif base in _TANGY:
        flavors = ("savoury", "tangy")
    elif category is not None:
        flavors = ("savoury",)
    return category, flavors, _ALIASES.get(base, ())
