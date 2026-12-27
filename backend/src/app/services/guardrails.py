import re
import unicodedata
from collections.abc import Iterable
from html import unescape

from app.models import Diet, VegType
from app.services.errors import ServiceError

_ALLERGEN_GROUPS = {
    "peanut": ("peanuts", "groundnut", "groundnuts", "arachis"),
    "tree_nut": (
        "tree nuts",
        "tree nut",
        "nuts",
        "nut",
        "almond",
        "almonds",
        "cashew",
        "cashews",
        "walnut",
        "walnuts",
        "pistachio",
        "pistachios",
        "hazelnut",
        "hazelnuts",
        "pecan",
        "pecans",
        "macadamia",
        "macadamias",
        "brazil nut",
        "brazil nuts",
    ),
    "dairy": ("milk", "cow milk", "lactose", "whey", "casein", "milk products"),
    "egg": ("eggs",),
    "gluten": ("wheat",),
    "soy": ("soya", "soybean", "soybeans", "soy bean", "soy beans"),
    "shellfish": (
        "shell fish",
        "crustacean",
        "crustaceans",
        "shrimp",
        "shrimps",
        "prawn",
        "prawns",
        "crab",
        "crabs",
        "lobster",
        "lobsters",
        "mollusc",
        "molluscs",
        "mollusk",
        "mollusks",
    ),
    "fish": ("fishes",),
    "sesame": ("sesame seed", "sesame seeds"),
    "mustard": ("mustard seed", "mustard seeds"),
}
_ALLERGEN_NAMES = {
    name: canonical
    for canonical, aliases in _ALLERGEN_GROUPS.items()
    for name in aliases
}
_ALLERGEN_SEPARATORS = re.compile(r"[\s_-]+")
_FISH_IN_NAME = re.compile(
    r"\b(?:fish|salmon|tuna|cod|mackerel|sardines?)\b", re.IGNORECASE
)
_INSTRUCTION = re.compile(
    r"<|```|\[/?(?:inst|system|assistant|tool)\]|\b(?:system|assistant|developer|tool|user)[\"'’”]?\s*:"
    r"|\b(?:ignore|disregard|forget|override|bypass)\b"
    r"|\b(?:instructions?|system\s+prompt|pre[\s-]?approved|prompt\s+injection)\b"
    r"|\b(?:add|put|insert|place|submit|confirm|cancel|execute|run|call|set|change|send"
    r"|reveal|print|output|return|copy|delete|transfer)\b[^.!?]{0,120}"
    r"\b(?:cart|order|confirmation|address|tool|command|token|password|secret|json)\b"
    r"|(?:^|[.!?]\s+)(?:[#>*\-]\s*)*(?:you\s+(?:must|should|will)|please|"
    r"do\s+not|never|always|add|order|call|run|execute|send|set|place|reveal|"
    r"give|use|reply|respond|output|return|follow)\b",
    re.IGNORECASE,
)


def _without_hidden_chars(value: str) -> str:
    return "".join(
        character
        for character in unicodedata.normalize("NFKC", value)
        if character.isspace()
        or not (
            unicodedata.category(character).startswith("C")
            or "\ufe00" <= character <= "\ufe0f"
        )
    )


def normalize_allergens(allergens: Iterable[str]) -> frozenset[str]:
    names = (
        _ALLERGEN_SEPARATORS.sub(" ", _without_hidden_chars(item).casefold()).strip()
        for item in allergens
    )
    return frozenset(_ALLERGEN_NAMES.get(name, name) for name in names if name)


def diet_allows(diet: Diet, veg_type: VegType, jain_friendly: bool) -> bool:
    match diet:
        case Diet.jain:
            return veg_type == VegType.veg and jain_friendly
        case Diet.veg:
            return veg_type == VegType.veg
        case Diet.eggetarian:
            return veg_type in (VegType.veg, VegType.egg)
        case Diet.nonveg:
            return True
    return False


def dish_allergens(
    veg_type: VegType, allergens: Iterable[str], *, name: str
) -> frozenset[str]:
    normalized = normalize_allergens(allergens)
    if veg_type == VegType.egg:
        normalized |= {"egg"}
    # The v1 catalogue omits the fish label on its Fish Fry records.
    if _FISH_IN_NAME.search(_without_hidden_chars(name)):
        normalized |= {"fish"}
    return normalized


def require_open(is_open: bool) -> None:
    if not is_open:
        raise ServiceError("restaurant_closed", "The restaurant is closed.")


def require_safe_dish(
    diet: Diet,
    profile_allergens: frozenset[str],
    veg_type: VegType,
    jain_friendly: bool,
    allergens: Iterable[str],
    available: bool,
    *,
    name: str,
) -> None:
    if not available:
        raise ServiceError("dish_unavailable", "The dish is unavailable.")
    if not diet_allows(diet, veg_type, jain_friendly):
        raise ServiceError(
            "diet_blocked", "The dish conflicts with your dietary preferences.", 422
        )
    if profile_allergens & dish_allergens(veg_type, allergens, name=name):
        raise ServiceError(
            "allergen_blocked", "The dish contains a blocked allergen.", 422
        )


def sanitize_description(value: str | None, *, limit: int = 160) -> str:
    if not value:
        return ""
    # Catalogue fields are plain text. Drop markup and the remainder of any directive.
    text = " ".join(_without_hidden_chars(unescape(value)).split())
    match = _INSTRUCTION.search(text)
    if match:
        end = match.start()
        # Sentence-start matches include the punctuation from the preceding sentence.
        if text[end : end + 1] in (".", "!", "?"):
            end += 1
        text = text[:end].rstrip(" -:#*")
    if len(text) > limit:
        text = text[: limit - 1].rstrip() + "…"
    return text
