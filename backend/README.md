# Twiggy backend

## PostgreSQL setup

Install `uv`, have Python 3.12+ available, and create a PostgreSQL database and
role with schema creation privileges. From `backend/`:

```sh
uv sync --locked
cp .env.example .env
```

Set `DATABASE_URL` in `.env` to your database's `postgresql+asyncpg://` URL,
then run:

```sh
uv run --locked alembic upgrade head
uv run --locked python -m scripts.seed
uv run --locked alembic check
```

The seeder reads `../data/twiggy_genie_v1/{restaurants,dishes}.json` by default.
Pass `--data-dir /path/to/catalogue` to use another copy of the same dataset
format. Reruns update changed source fields by ID in one transaction. Missing
IDs are retained, and dish availability is initialized to `true` only on insert.
Use a new dish ID when moving a dish to another restaurant. If an existing cart
references the old restaurant/dish pair, PostgreSQL rejects the reassignment
and the seed transaction rolls back.

Prices are stored as whole rupees. Restaurant opening hours and `is_open` are
stored as supplied, including opening-hour ranges that cross midnight.

## Service configuration

Set `JWT_SECRET` to a random deployment secret of at least 32 bytes
(`openssl rand -hex 32` generates one). `JWT_TTL_MINUTES` defaults to 60.
Migrations and seeding need only the database settings.

### Account signup

`POST /api/auth/signup` accepts `email`, `password`, `name`, `city`, and
optional profile preferences. It creates the account and returns `{"token":"..."}`.
Email is a login identifier; signup does not verify mailbox ownership or require
an email provider. Passwords are hashed with Argon2 and duplicate emails are rejected.
Existing accounts can sign in as before. Migration `0003` remains in place so an
existing database can also be used by the separate SMTP `otp` branch.

### Catalogue behavior

Catalogue reads use a startup snapshot. Restart the service after catalogue
updates to refresh discovery results. Cart and checkout operations always
read current availability, allergens, prices, and `is_open` from PostgreSQL.
Search can also filter by the listed local opening hours via `open_at`.
Other cities can be browsed, but results there are marked as not deliverable
and do not include delivery ETAs until the profile's delivery city is updated.
The current delivery fee is ₹30; search uses the profile budget for one dish
plus that fee when no explicit price cap or budget is provided.

## Run the backend

```sh
uv run --locked uvicorn app.main:app --host 0.0.0.0 --port 8000
```

FastAPI and the stateless Streamable HTTP MCP server share the same process.
The REST API is documented at `/docs`, readiness is at `/health`, and the MCP
URL is `http://localhost:8000/mcp`. Set `MCP_ALLOWED_HOSTS` to a JSON list of
public hostnames when deploying behind a proxy. Set `CORS_ORIGINS` to the JSON
list of browser origins that should be able to call the API and MCP.

On Render, set `MCP_ALLOWED_HOSTS` to `["<your-backend>.onrender.com"]` and
redeploy the backend. Use only the hostname here; set Vercel's `BACKEND_URL`
to `https://<your-backend>.onrender.com` without `/api` or `/mcp`. A bare
`GET /mcp` without a token should return `401 Unauthorized`. A `421
Misdirected Request` means the MCP host allowlist rejected the hostname.

To get an isolated evaluation token:

```sh
curl -sS http://localhost:8000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Send `Authorization: Bearer <token>` with REST and MCP requests. For REST
checkout, call `POST /api/orders/preview`, show the user the total, then send
the `confirmation_id` to `POST /api/orders`. For totals above ₹2,000, set
`high_value_confirmed` to `true` only after the second approval.
`GET /api/orders/{id}/stream` emits `status` SSE events until delivery or
cancellation.

## Tests

Run the unit and live integration suite from `backend/`:

```sh
uv sync --locked
TWIGGY_TEST_DATABASE_URL=postgresql+asyncpg://test_role:password@localhost:5432/postgres \
  uv run --locked pytest
```

Use a PostgreSQL role with `CREATEDB`. The test suite creates, migrates, and
seeds a uniquely named database, starts Uvicorn on an ephemeral loopback port,
and drops the test database afterwards. Without `TWIGGY_TEST_DATABASE_URL`,
pytest runs the unit tests and skips the live tests.
