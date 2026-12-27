import asyncio
import json
import re
from datetime import UTC, datetime, timedelta
from functools import partial
from uuid import UUID, uuid4

import httpx
import jwt
import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import undefer

from app.api.dependencies import get_sessions, get_settings
from app.main import create_app
from app.models import User
from app.services import signup_verification
from tests.helpers import (
    EVAL_PROFILE,
    add_item,
    assert_error,
    json_response,
    place,
    preview,
)

pytestmark = pytest.mark.integration


@pytest.mark.parametrize(
    ("city", "latitude", "longitude"),
    [
        ("Bengaluru", 12.9716, 77.5946),
        ("Mumbai", 19.0760, 72.8777),
        ("Delhi", 28.6139, 77.2090),
        ("Hyderabad", 17.3850, 78.4867),
        ("Chennai", 13.0827, 80.2707),
        ("Pune", 18.5204, 73.8567),
    ],
)
async def test_eval_token_sets_isolated_profile_and_city_center(
    client, eval_user, city, latitude, longitude
):
    auth = await eval_user(
        city=city.casefold(), diet="jain", allergens=[" Peanuts "], budget=610
    )
    profile = json_response(await client.get("/api/profile", headers=auth))

    assert profile["city"] == city
    assert (profile["lat"], profile["lng"]) == pytest.approx((latitude, longitude))
    assert profile["email"] is None
    assert profile["diet"] == "jain"
    assert profile["allergens"] == ["peanut"]
    assert profile["default_budget"] == 610


async def test_eval_contract_and_invalid_profiles(client):
    token = json_response(await client.post("/api/eval/token", json=EVAL_PROFILE))
    assert set(token) == {"token"}
    assert isinstance(token["token"], str) and token["token"]

    unsupported = await client.post(
        "/api/eval/token", json={**EVAL_PROFILE, "city": "London"}
    )
    assert_error(unsupported, 422, "unsupported_city")
    for fields in (
        {"diet": "keto"},
        {"budget": "500"},
        {"allergens": "milk"},
        {"extra": True},
    ):
        invalid = await client.post("/api/eval/token", json={**EVAL_PROFILE, **fields})
        assert invalid.status_code == 422


async def test_readiness_and_expired_bearer(client, postgres, eval_user):
    assert json_response(await client.get("/health")) == {
        "status": "ok",
        "database": "ok",
        "catalogue": "ready",
    }
    auth = await eval_user()
    profile = json_response(await client.get("/api/profile", headers=auth))
    now = datetime.now(UTC)
    claims = {
        "sub": profile["id"],
        "iss": "twiggy",
        "aud": "twiggy-backend",
        "iat": now - timedelta(hours=1),
    }
    key = postgres.jwt_secret.get_secret_value()
    valid = jwt.encode(
        {**claims, "exp": now + timedelta(minutes=1)}, key, algorithm="HS256"
    )
    response = await client.get(
        "/api/profile", headers={"Authorization": f"Bearer {valid}"}
    )
    assert json_response(response)["id"] == profile["id"]

    expired = jwt.encode(
        {**claims, "exp": now - timedelta(minutes=1)}, key, algorithm="HS256"
    )
    for headers in ({}, {"Authorization": f"Bearer {expired}"}):
        response = await client.get("/api/profile", headers=headers)
        assert_error(response, 401, "unauthorized")
        assert response.headers["WWW-Authenticate"] == "Bearer"


@pytest.fixture
async def signup_http(postgres, sessions, monkeypatch):
    sent = []

    def deliver(request):
        assert request.method == "POST"
        assert request.url == httpx.URL("https://api.resend.com/emails")
        assert request.headers["Authorization"] == "Bearer test-resend-key"
        message = json.loads(request.content)
        assert message["from"] == "twiggy@example.com"
        assert message["subject"] == "Your Twiggy verification code"
        code = re.search(r"\b[0-9]{6}\b", message["text"]).group()
        sent.append((message["to"][0], code))
        return httpx.Response(200, json={"id": str(uuid4())})

    monkeypatch.setattr(
        signup_verification, "AsyncClient",
        partial(httpx.AsyncClient, transport=httpx.MockTransport(deliver)), raising=False,
    )
    settings = type(postgres)(
        _env_file=None,
        database_url=postgres.database_url,
        jwt_secret=postgres.jwt_secret,
        resend_api_key="test-resend-key",
        resend_from="twiggy@example.com",
    )
    app = create_app(settings)
    app.dependency_overrides[get_sessions] = lambda: sessions
    app.dependency_overrides[get_settings] = lambda: settings
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client, sent


async def test_signup_login_and_profile_patch_use_argon2(signup_http, sessions):
    client, sent = signup_http
    email = f"twiggy-{uuid4().hex}@example.com"
    password = "  a strong test passphrase  "
    request = {"email": email, "password": password, "name": "Tester", "city": "Pune"}
    challenge = json_response(
        await client.post("/api/auth/signup/code", json={"email": email.upper()}), 202
    )
    assert set(challenge) == {"challenge_id", "email"}
    assert challenge["email"] == email
    assert (await client.post("/api/auth/signup", json=request)).status_code == 422
    assert_error(
        await client.post("/api/auth/login", json={"email": email, "password": password}),
        401,
        "unauthorized",
    )
    assert sent[0][0] == email
    verified = {**request, **challenge, "code": sent[0][1]}
    results = await asyncio.gather(
        *(client.post("/api/auth/signup", json=verified) for _ in range(2))
    )
    success, replay = sorted(results, key=lambda response: response.status_code)
    signed_up = json_response(success, 201)
    assert_error(replay, 400, "invalid_signup_code")
    auth = {"Authorization": f"Bearer {signed_up['token']}"}
    profile = json_response(await client.get("/api/profile", headers=auth))
    assert profile["email"] == email and "password_hash" not in profile

    async with sessions() as session:
        user = await session.scalar(
            select(User)
            .options(undefer(User.password_hash))
            .where(User.id == UUID(profile["id"]))
        )
        assert (
            user.password_hash.startswith("$argon2id$")
            and password not in user.password_hash
        )

    signed_in = json_response(
        await client.post(
            "/api/auth/login", json={"email": email.upper(), "password": password}
        )
    )
    signed_in_profile = json_response(
        await client.get(
            "/api/profile", headers={"Authorization": f"Bearer {signed_in['token']}"}
        )
    )
    assert signed_in_profile["id"] == profile["id"]
    assert_error(
        await client.post("/api/auth/signup/code", json={"email": email}),
        409,
        "email_exists",
    )
    assert_error(
        await client.post(
            "/api/auth/login", json={"email": email, "password": password.strip()}
        ),
        401,
        "unauthorized",
    )
    failure = await client.post(
        "/api/auth/signup", json={**verified, "password": "abc123"}
    )
    assert failure.status_code == 422 and "abc123" not in failure.text

    changed = json_response(
        await client.patch(
            "/api/profile",
            headers=auth,
            json={
                "city": "Delhi",
                "diet": "veg",
                "address": "New delivery address",
                "allergens": ["milk"],
            },
        )
    )
    assert changed["city"] == "Delhi"
    assert (changed["lat"], changed["lng"]) == pytest.approx((28.6139, 77.2090))
    assert changed["allergens"] == ["dairy"]
    assert changed["address"] == "New delivery address"


async def test_signup_code_resend_expiry_and_attempts(signup_http, sessions):
    client, sent = signup_http
    email = f"twiggy-{uuid4().hex}@example.com"
    request = {
        "email": email, "password": "test passphrase", "name": "Tester", "city": "Pune"
    }

    async def send():
        return await client.post("/api/auth/signup/code", json={"email": email})

    async def verify(challenge, code, **overrides):
        return await client.post(
            "/api/auth/signup", json={**request, **challenge, "code": code, **overrides}
        )

    async def age(minutes):
        async with sessions.begin() as session:
            await session.execute(
                text(
                    "UPDATE signup_challenges "
                    "SET sent_at = sent_at - make_interval(mins => :minutes) "
                    "WHERE email = :email"
                ),
                {"email": email, "minutes": minutes},
            )

    first, cooldown = sorted(
        await asyncio.gather(send(), send()), key=lambda response: response.status_code
    )
    first_challenge = json_response(first, 202)
    assert_error(cooldown, 429, "signup_resend_cooldown")
    assert len(sent) == 1
    await age(2)
    second_challenge = json_response(await send(), 202)
    assert second_challenge != first_challenge
    assert_error(await verify(first_challenge, sent[0][1]), 400, "invalid_signup_code")
    code = sent[1][1]
    assert_error(
        await verify(second_challenge, code, email=f"other-{email}"),
        400,
        "invalid_signup_code",
    )
    wrong_code = "000000" if code != "000000" else "000001"
    for _ in range(5):
        assert_error(await verify(second_challenge, wrong_code), 400, "invalid_signup_code")
    assert_error(await verify(second_challenge, code), 400, "invalid_signup_code")

    await age(2)
    third_challenge = json_response(await send(), 202)
    await age(11)
    assert_error(await verify(third_challenge, sent[2][1]), 400, "invalid_signup_code")


async def test_failed_resend_keeps_previous_code(signup_http, sessions, monkeypatch):
    client, sent = signup_http
    email = f"twiggy-{uuid4().hex}@example.com"
    original = json_response(
        await client.post("/api/auth/signup/code", json={"email": email}), 202
    )
    async with sessions.begin() as session:
        await session.execute(
            text(
                "UPDATE signup_challenges "
                "SET sent_at = sent_at - interval '2 minutes' WHERE email = :email"
            ),
            {"email": email},
        )

    def unavailable(_request):
        return httpx.Response(403, json={"message": "private email provider failure"})

    monkeypatch.setattr(
        signup_verification, "AsyncClient",
        partial(httpx.AsyncClient, transport=httpx.MockTransport(unavailable)),
    )
    response = await client.post("/api/auth/signup/code", json={"email": email})
    assert_error(response, 503, "signup_email_unavailable")
    assert "private email provider failure" not in response.text
    assert len(sent) == 1
    account = {
        **original,
        "email": email,
        "code": sent[0][1],
        "name": "Tester",
        "city": "Pune",
        "password": "test passphrase",
    }
    assert json_response(await client.post("/api/auth/signup", json=account), 201)["token"]


async def test_eval_users_with_same_profile_have_separate_carts_and_orders(
    client, eval_user
):
    first, second = await eval_user(), await eval_user()
    ids = [
        json_response(await client.get("/api/profile", headers=auth))["id"]
        for auth in (first, second)
    ]
    assert ids[0] != ids[1]

    await add_item(client, first)
    assert json_response(await client.get("/api/cart", headers=second))["items"] == []
    quote = await preview(client, first)
    assert_error(
        await place(client, second, quote["confirmation_id"]),
        404,
        "confirmation_not_found",
    )
    order = json_response(await place(client, first, quote["confirmation_id"]), 201)

    assert json_response(await client.get("/api/orders", headers=second)) == []
    path = f"/api/orders/{order['id']}"
    for method, suffix in (("GET", ""), ("GET", "/stream"), ("POST", "/cancel")):
        assert_error(
            await client.request(method, path + suffix, headers=second),
            404,
            "order_not_found",
        )


async def test_catalogue_search_applies_filters_and_caps_safe_matches(
    client, eval_user
):
    auth = await eval_user(allergens=["Peanuts", "tree nuts"])
    response = json_response(await client.get("/api/restaurants", headers=auth))
    restaurants = response["restaurants"]
    assert len(restaurants) == 8
    for restaurant in restaurants:
        assert (
            restaurant["city"] == "Bengaluru"
            and restaurant["is_open"]
            and restaurant["deliverable"]
        )
        assert 1 <= len(restaurant["dishes"]) <= 3
        for dish in restaurant["dishes"]:
            assert dish["veg_type"] == "veg"
            assert not {"peanut", "tree_nut"} & set(dish["allergens"])
            assert dish["price"] + 30 <= 500
            assert dish["eta_minutes"] >= restaurant["eta_minutes"]

    matching = json_response(
        await client.get(
            "/api/restaurants",
            headers=auth,
            params={
                "query": "Chaat Hub 1",
                "min_rating": 4.7,
                "max_price": 300,
                "limit": 1,
            },
        )
    )["restaurants"]
    assert [restaurant["id"] for restaurant in matching] == ["R001"]
    assert all(dish["price"] <= 300 for dish in matching[0]["dishes"])

    before_opening = await client.get(
        "/api/restaurants", headers=auth, params={"open_at": "04:00"}
    )
    assert json_response(before_opening)["restaurants"] == []
    other_city = await client.get(
        "/api/restaurants", headers=auth, params={"city": "Mumbai", "limit": 1}
    )
    [browse] = json_response(other_city)["restaurants"]
    assert browse["city"] == "Mumbai" and browse["deliverable"] is False
    assert browse["eta_minutes"] is None


async def test_catalogue_search_uses_aliases_and_flavor_tags(client, eval_user):
    auth = await eval_user(diet="veg")
    result = json_response(
        await client.get(
            "/api/restaurants/R001/menu",
            headers=auth,
            params={"query": "rawa upma", "category": "main"},
        )
    )
    assert result["dishes"]
    assert all(dish["name"].startswith("Rava Upma") for dish in result["dishes"])
    tangy = {"flavor": "tangy", "veg_type": "veg"}
    result = json_response(
        await client.get("/api/restaurants/R001/menu", headers=auth, params=tangy)
    )
    assert result["dishes"]
    assert all("tangy" in dish["flavor_tags"] for dish in result["dishes"])
    peanut_free = await eval_user(diet="veg", allergens=["peanut"])
    result = json_response(
        await client.get("/api/restaurants/R001/menu", headers=peanut_free, params=tangy)
    )
    assert result["dishes"] == []


async def test_nonveg_filter_selects_meat_and_respects_profile(client, eval_user):
    for diet in ("nonveg", "veg"):
        auth = await eval_user(diet=diet)
        search_response = await client.get(
            "/api/restaurants", params={"veg_type": "nonveg"}, headers=auth
        )
        menu_response = await client.get(
            "/api/restaurants/R001/menu", params={"veg_type": "nonveg"}, headers=auth
        )
        if diet == "veg":
            assert_error(search_response, 422, "diet_conflict")
            assert_error(menu_response, 422, "diet_conflict")
            continue
        search = json_response(search_response)
        menu = json_response(menu_response)
        dishes = [dish for restaurant in search["restaurants"] for dish in restaurant["dishes"]]
        assert dishes and menu["dishes"]
        assert all(dish["veg_type"] == "nonveg" for dish in dishes + menu["dishes"])


async def test_spicy_menu_and_search_keep_the_other_limits(client, eval_user):
    veg = await eval_user(diet="veg")
    menu = json_response(
        await client.get(
            "/api/restaurants/R001/menu",
            params={"min_spice_level": 3, "max_spice_level": 4},
            headers=veg,
        )
    )
    assert {dish["spice_level"] for dish in menu["dishes"]} == {3, 4}

    jain = await eval_user(city="Pune", diet="jain", allergens=["peanut"])
    search = json_response(
        await client.get(
            "/api/restaurants",
            params={"min_spice_level": 3, "max_eta_minutes": 30, "budget": 499},
            headers=jain,
        )
    )
    dishes = [
        dish for restaurant in search["restaurants"] for dish in restaurant["dishes"]
    ]
    assert dishes
    assert all(
        dish["spice_level"] >= 3
        and dish["eta_minutes"] <= 30
        and dish["price"] + 30 < 500
        for dish in dishes
    )


async def test_spicy_search_can_add_milder_savoury_options(client, eval_user):
    auth = await eval_user(city="Pune", diet="jain", allergens=["peanut"])
    result = json_response(
        await client.get(
            "/api/restaurants",
            params={
                "min_spice_level": 3,
                "include_milder_alternatives": "true",
                "max_eta_minutes": 30,
                "budget": 499,
            },
            headers=auth,
        )
    )
    spicy = [dish for restaurant in result["restaurants"] for dish in restaurant["dishes"]]
    milder = [
        dish for restaurant in result["milder_alternatives"]
        for dish in restaurant["dishes"]
    ]
    assert len(spicy) == 1
    assert [dish["name"] for dish in milder] == [
        "Idli Sambar (Regular)",
        "Medu Vada (Combo)",
        "Rava Upma",
        "Jeera Rice (Combo)",
    ]
    assert all(dish["spice_level"] >= 3 for dish in spicy)
    assert all(dish["spice_level"] < 3 for dish in milder)
    assert all(
        restaurant["cuisine"] != "Desserts"
        for restaurant in result["restaurants"] + result["milder_alternatives"]
    )
    assert all(
        dish["eta_minutes"] <= 30
        and dish["price"] + 30 < 500
        and dish["jain_friendly"]
        and "peanut" not in dish["allergens"]
        for dish in spicy + milder
    )


async def test_spicy_search_limits_each_ranked_restaurant_group(client, eval_user):
    auth = await eval_user(city="Pune", diet="jain", allergens=["peanut"])
    result = json_response(
        await client.get(
            "/api/restaurants",
            params={"min_spice_level": 3, "include_milder_alternatives": "true", "limit": 1},
            headers=auth,
        )
    )
    assert len(result["restaurants"]) == len(result["milder_alternatives"]) == 1


@pytest.mark.parametrize(
    ("diet", "dish_id", "restaurant_id", "allowed"),
    [
        ("veg", "D0002", "R001", False),
        ("veg", "D0159", "R007", False),
        ("jain", "D0001", "R001", False),
        ("jain", "D0003", "R001", True),
        ("eggetarian", "D0159", "R007", True),
        ("eggetarian", "D0002", "R001", False),
        ("nonveg", "D0002", "R001", True),
    ],
)
async def test_diet_is_enforced_in_menu_and_cart(
    client, eval_user, diet, dish_id, restaurant_id, allowed
):
    auth = await eval_user(diet=diet)
    menu = json_response(await client.get(f"/api/restaurants/{restaurant_id}/menu", headers=auth))
    assert (dish_id in {dish["id"] for dish in menu["dishes"]}) is allowed
    response = await client.post("/api/cart", headers=auth, json={"dish_id": dish_id})
    if allowed:
        assert json_response(response)["items"][0]["dish_id"] == dish_id
    else:
        assert_error(response, 422, "diet_blocked")


@pytest.mark.parametrize(
    ("allergen", "dish_id", "restaurant_id", "city"),
    [
        ("Peanuts", "D0010", "R001", "Bengaluru"),
        ("Tree Nuts", "D0003", "R001", "Bengaluru"),
        ("Milk", "D0151", "R007", "Bengaluru"),
        ("eggs", "D0159", "R007", "Bengaluru"),
        ("fish", "D0352", "R015", "Delhi"),
    ],
)
async def test_allergen_synonyms_block_discovery_and_cart(
    client, eval_user, allergen, dish_id, restaurant_id, city
):
    auth = await eval_user(diet="nonveg", allergens=[allergen], city=city)
    menu = json_response(
        await client.get(f"/api/restaurants/{restaurant_id}/menu", headers=auth)
    )
    assert dish_id not in {dish["id"] for dish in menu["dishes"]}
    response = await client.post("/api/cart", headers=auth, json={"dish_id": dish_id})
    assert_error(response, 422, "allergen_blocked")
    assert json_response(await client.get("/api/cart", headers=auth))["items"] == []


async def test_cart_requires_explicit_reset_for_another_restaurant(client, eval_user):
    auth = await eval_user()
    first_cart = await add_item(client, auth)
    assert first_cart["restaurant_id"] == "R001"
    body = {"dish_id": "D0151"}
    assert_error(
        await client.post("/api/cart", headers=auth, json=body),
        409,
        "cart_restaurant_conflict",
    )
    assert json_response(await client.get("/api/cart", headers=auth)) == first_cart
    new_cart = json_response(
        await client.post("/api/cart", headers=auth, json={**body, "reset_cart": True})
    )
    assert new_cart["restaurant_id"] == "R007"
    assert [line["dish_id"] for line in new_cart["items"]] == ["D0151"]
    assert json_response(await client.delete("/api/cart", headers=auth))["items"] == []
