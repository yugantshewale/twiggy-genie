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

### Signup email verification

Signup sends codes through the Resend HTTPS API, which works on Render Free.

1. Create a **Sending access** key in [Resend](https://resend.com/api-keys).
2. For public signup, [verify a domain you own](https://resend.com/domains) and
   use an address on that domain, such as `accounts@mail.example.com`. For
   testing without a domain, use `onboarding@resend.dev` and sign up only with
   the email address associated with your Resend account.
3. In the Render backend service's **Environment** tab, set `RESEND_API_KEY`
   to the key and `RESEND_FROM` to the sender email address. Save and deploy
   the backend version that uses Resend. Remove the old `SMTP_*` settings.
4. Sign up with a fresh email address to confirm delivery and code verification.

For local development, set the same variables in `backend/.env`. No Vercel
settings or new database migration are needed. Existing accounts, demo
profiles, and `/api/eval/token` work without Resend.

`POST /api/auth/signup/code` accepts `{"email":"user@example.com"}` and returns
a `challenge_id` and the normalized delivery address (the same address Twiggy
uses for login). Send that ID and the six-digit `code` with the usual account
details to `POST /api/auth/signup` to create the account and receive a token.
Codes expire after 10 minutes or five wrong attempts. To resend, call the code
endpoint again after 60 seconds and use the new challenge ID.

For public signup, apply an ingress rate limit to `/api/auth/signup/code` to
limit bulk sends across different email addresses. Periodically prune expired
challenges with `DELETE FROM signup_challenges WHERE sent_at < now() - interval '10 minutes';`.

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
