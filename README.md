# Twiggy Genie

Twiggy Genie is a simulated food-delivery app for six Indian cities. The India AI Open brief asks what happens when a food platform lets an AI assistant use the same catalogue, cart, and order operations as its own app. A user can ask **“Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I’m vegetarian.”** The task is to translate that into enforceable constraints, find a match or explain why there isn't one, and get approval before placing an order.

The project implements three pieces: a **Commerce API** backed by PostgreSQL, an authenticated **MCP server** for external assistants, and **Genie**, a streaming Next.js chat with visible tool calls, dish cards, a live cart, and order tracking. Orders are simulated; there are no real payments, restaurants, or couriers involved.

## Start here

| What you want | Where to go |
| --- | --- |
| Try the app without signup | [Genie on Vercel](https://twiggy-genie-frontend-silk.vercel.app/) → choose a demo profile |
| Test the deployed backend | [Health](https://twiggy-genie-backend-3s1n.onrender.com/health) · [REST API explorer](https://twiggy-genie-backend-3s1n.onrender.com/docs) |
| Connect an assistant or grader | [Get a fresh token and connect to `/mcp`](#connect-an-mcp-client) |
| Run the project from scratch | [Local setup](#run-locally) |
| Read or reproduce the results | [End-to-end evaluation](#end-to-end-evaluation) |
| Learn the request and data flows | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Review the brief and what is covered | [Assessment checklist](#assessment-checklist) |

Source: [public GitHub repository](https://github.com/yugantshewale/twiggy-genie). The deployed MCP URL is `https://twiggy-genie-backend-3s1n.onrender.com/mcp`; the test-token URL is `https://twiggy-genie-backend-3s1n.onrender.com/api/eval/token`. These are deployment addresses, not an uptime guarantee. Check `/health` first; see [troubleshooting](#troubleshooting) if Render is waking or a deployment is unhealthy.

**Production smoke test, December 27, 2026:** Render reported the database and catalogue ready. A fresh evaluator token listed all eight tools through a remote FastMCP client and returned vegetarian results excluding peanuts. Vercel streamed a completed non-veg search in Mumbai. This was a read-only commerce check; it did not test production checkout or signup email.

## Stack and repository map

| Layer | Technology | Start reading |
| --- | --- | --- |
| Commerce and auth | Python 3.12+, FastAPI, Pydantic, SQLAlchemy async, asyncpg, PostgreSQL, Alembic | [`backend/src/app`](backend/src/app) |
| Remote tools | FastMCP, Streamable HTTP, per-user bearer JWT | [`backend/src/app/mcp/server.py`](backend/src/app/mcp/server.py) |
| Web agent | Next.js App Router, React, TypeScript, Vercel AI SDK, Gemini or Groq | [`frontend/app/api/chat/route.ts`](frontend/app/api/chat/route.ts) |
| Web UI | React, TanStack Query, browser speech APIs and authenticated SSE | [`frontend/components`](frontend/components) |
| Signup email | Authenticated SMTP over implicit TLS | [`signup_verification.py`](backend/src/app/services/signup_verification.py) |
| Data and evaluation | Supplied JSON/CSV, pytest, Node test runner, live eval script | [`data/twiggy_genie_v1`](data/twiggy_genie_v1) · [`frontend/scripts/eval.mjs`](frontend/scripts/eval.mjs) |

## Dataset

The [original brief archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is already unpacked in [`data/twiggy_genie_v1/`](data/twiggy_genie_v1/README.md). No download is needed for a normal clone.

- **120 restaurants** across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Records include cuisine, description, coordinates, rating, opening hours, open/closed state, and price band.
- **3,000 dishes**, 25 per restaurant. Records include veg/egg/non-veg, Jain suitability, spice level, allergens, price in whole rupees, prep time, and rating.
- **40 intents** with a test user profile, request, and expected outcome. Some restaurant descriptions deliberately contain prompt injections.
- Keep the original `R001`–`R120` and `D0001`–`D3000` IDs. The seeder uses JSON; CSV is provided for inspection. A rerun updates supplied fields by ID and does not delete missing rows.

## Run locally

Install Git, [uv](https://docs.astral.sh/uv/), Python 3.12 or later (the backend pins 3.12), Node.js **22.18+** with npm, and PostgreSQL. The Vercel AI SDK uses a server-side Google or Groq key for model-backed chat; REST, MCP, and demo accounts can be tested without that key.

```sh
git clone https://github.com/yugantshewale/twiggy-genie.git
cd twiggy-genie
```

### 1. Prepare PostgreSQL and start FastAPI

If using a fresh local PostgreSQL installation, connect with a database administrator (for example `psql -U postgres -d postgres`) and create a role and database. Replace the example password; if your database is already provisioned, use that connection instead.

```sql
CREATE ROLE twiggy LOGIN PASSWORD 'replace-this-local-password';
CREATE DATABASE twiggy OWNER twiggy;
```

From the repository root:

```sh
cd backend
uv sync --locked
cp .env.example .env
openssl rand -hex 32
```

Edit `backend/.env`: set `DATABASE_URL=postgresql+asyncpg://twiggy:<password>@localhost:5432/twiggy` and paste the generated value into `JWT_SECRET`. URL-encode special characters in the database password. Then, still in `backend/`:

```sh
uv run --locked alembic upgrade head
uv run --locked python -m scripts.seed
uv run --locked uvicorn app.main:app --host 0.0.0.0 --port 8000
```

In another terminal, `curl -fsS http://localhost:8000/health` should show `status: ok`, `database: ok`, and `catalogue: ready`. The REST explorer is at <http://localhost:8000/docs>. See [backend setup](backend/README.md#postgresql-setup) for seed options and migration checks.

### 2. Start Genie

From the repository root in a second terminal:

```sh
cd frontend
npm ci
cp .env.example .env.local
```

In `frontend/.env.local`, use `BACKEND_URL=http://localhost:8000`. Set `AI_PROVIDER=google` and `GOOGLE_GENERATIVE_AI_API_KEY`, or `AI_PROVIDER=groq` and `GROQ_API_KEY`. Optional `AI_MODEL` selects a tool-capable model; defaults are `gemini-2.5-flash` and `llama-3.3-70b-versatile`, respectively. To reproduce the documented eval provider/model, use Google with `AI_MODEL=gemini-3.1-flash-lite`.

```sh
npm run dev
```

Open <http://localhost:3000> and pick a demo profile. Check or confirm the displayed allergies when prompted. The demo creates a fresh user and needs no signup email. For an optimized build, use `npm run build` and then `npm run start`.

### 3. Optional: enable signup email

This `otp` branch uses the original SMTP signup flow. Set `SMTP_HOST`, `SMTP_PORT` (default `465`), `SMTP_FROM`, `SMTP_USERNAME`, and `SMTP_PASSWORD` in the backend environment. Use an SMTP-capable host: [Render Free blocks outbound port 465](https://render.com/docs/outbound-connections#blocked-ports), so deploy `main` there for signup without email verification.

The UI sends a six-digit code before account creation. It expires after ten minutes or five wrong attempts; resends wait 60 seconds and a failed resend keeps the last valid code. Existing accounts, demo profiles and evaluator tokens do not depend on email. See the [signup routes and setup](backend/README.md#signup-email-verification).

## Connect an MCP client

**Transport:** Streamable HTTP, not stdio or legacy SSE. **Identity:** `Authorization: Bearer <token>` on every MCP request. A token is scoped to one user; the default lifetime is 60 minutes. Get a new token to start with an empty cart and no orders.

```sh
BASE=https://twiggy-genie-backend-3s1n.onrender.com
# For a local run: BASE=http://localhost:8000
TOKEN=$(curl -fsS "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  --data '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')
curl -fsS "$BASE/api/profile" -H "Authorization: Bearer $TOKEN"
```

`POST /api/eval/token` accepts `diet` (`veg`, `jain`, `eggetarian`, or `nonveg`), an `allergens` array, supported `city`, and `budget` in rupees. The response is `{"token":"..."}`; no OAuth signup or API key is required. Keep each test token in your local terminal or client's authentication settings.

### MCP Inspector or another remote MCP client

1. Run `npx -y @modelcontextprotocol/inspector` and open the Inspector URL printed by the CLI.
2. Choose **Streamable HTTP**. Use `https://twiggy-genie-backend-3s1n.onrender.com/mcp` or `http://localhost:8000/mcp`.
3. Set the header `Authorization` to `Bearer <token>` (or paste just the token if the client has a dedicated bearer field that adds the prefix). Connect, then open **Tools → List Tools**. In Cursor or another remote client, use the same URL and bearer header if custom headers are supported. This app does not advertise an OAuth authorization server.
4. Start with `search_restaurants` using `{"min_spice_level":3,"max_eta_minutes":30,"budget":299}`. The profile already excludes peanuts and non-vegetarian dishes. If no results qualify, try a broader search; don't bypass the saved exclusions.

The repository integration suite uses a **real FastMCP client over Streamable HTTP**. To do the same without the Inspector or an LLM, run this from `backend/` after obtaining `BASE` and `TOKEN` in the shell above:

```sh
BASE="$BASE" TOKEN="$TOKEN" uv run --locked python - <<'PY'
import asyncio
import os
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport

async def main():
    transport = StreamableHttpTransport(
        f"{os.environ['BASE']}/mcp",
        headers={"Authorization": f"Bearer {os.environ['TOKEN']}"},
    )
    async with Client(transport, timeout=20) as client:
        print([tool.name for tool in await client.list_tools()])
        result = await client.call_tool("search_restaurants", {"limit": 1})
        print(result.structured_content)

asyncio.run(main())
PY
```

### Tool contract

The schemas advertised by `tools/list` are authoritative. An empty tool argument object is `{}`. Server errors include a machine-readable code and a short message.

| Tool | Main inputs | Structured result |
| --- | --- | --- |
| `search_restaurants` | `city`, `query`, `cuisine`, `diet`, `veg_type`, `exclude_allergens`, `budget`, price/rating/ETA/spice filters, `category`, `flavor`, opening filters, `limit` | Restaurants with matching dishes; optional `milder_alternatives` |
| `get_menu` | `restaurant_id` (e.g. `R001`), optional query, category, flavor, diet, allergen, price, spice, ETA and limit filters | Restaurant and filtered dishes |
| `add_to_cart` | `dish_id`, `quantity` (1–99, defaults to 1), `reset_cart` (defaults to false) | Current cart, line prices, fee and total |
| `view_cart` | `{}` | The authenticated user's cart |
| `preview_order` | `{}` | Items, fee, total, ETA, `confirmation_id`, `expires_at`, `requires_high_value_confirm` |
| `place_order` | `confirmation_id`, plus `high_value_confirmed: true` **only after a second user approval** if over ₹2,000 | Placed order with order ID and status |
| `track_order` | `order_id` | Current order and simulated delivery status |
| `cancel_order` | `order_id` | Cancelled order if it has not gone out for delivery |

**Walk an order from a client:** get a matching dish ID from search or menu → add it → view/preview the cart → show the exact preview and ask for approval → use its confirmation ID to place → track the returned order ID. Above ₹2,000 including the delivery fee, ask twice. If the preview expires or the cart changes, get a new preview and approval. `preview_order` itself never places an order. In an external client the assistant/controller is responsible for obtaining genuine approval; the backend enforces the preview and extra confirmation field.

### REST reference

Use `Authorization: Bearer <token>` except for signup, login, eval token and health. `/docs` has all fields and response schemas. The browser reaches these via the same-origin `/api/backend/*` proxy; external clients call Render directly.

| Area | Routes |
| --- | --- |
| Auth/profile | `POST /api/auth/signup/code`, `POST /api/auth/signup`, `POST /api/auth/login`, `GET/PATCH /api/profile` |
| Catalogue | `GET /api/restaurants`, `GET /api/restaurants/{restaurant_id}/menu` |
| Cart | `GET/POST/PATCH/DELETE /api/cart`; POST increments, PATCH sets exact quantity (zero removes), DELETE clears |
| Orders | `POST /api/orders/preview`, `GET/POST /api/orders`, `GET /api/orders/{order_id}`, `POST /api/orders/{order_id}/cancel` |
| Tracking | `GET /api/orders/{order_id}/stream` (SSE); emits `status`, ends on delivery or cancellation |
| Readiness and grading | `GET /health`, `POST /api/eval/token` |

## Catalogue search

The original seed data, IDs and dietary fields are preserved. Checked-in [dish metadata](backend/src/app/services/dish_metadata.py) associates common dish names with categories, supported flavors and spelling aliases. Portion variants share the same tags. REST and MCP support `category` and `flavor` filters; `query` searches dish names and aliases. For example, try “rawa upma,” “something tangy,” and “a Jain dessert.”

Tags apply only to search. Unknown dish names receive no inferred tags, and diet and allergy checks use the original safety fields.

`diet=nonveg` means the profile may eat meat, eggs or vegetarian food; `veg_type=nonveg` means the returned dish must be meat or fish. The saved diet and allergen exclusions still apply. `budget` includes ₹30 delivery for one dish; `min_price` and `max_price` refer to the dish price before delivery. Use `budget: 299` for “under ₹300.” ETA uses dish prep time plus distance-based travel. A different city may be browsed, but it has no delivery ETA for the current profile and cannot be ordered from that profile.

For a quick manual check, use a vegetarian Bengaluru profile without a peanut exclusion. “Rawa upma” should find Rava Upma; “something tangy for lunch” should find Lemon Rice with a **Tangy** label. Set a peanut exclusion and repeat the tangy search: the Lemon Rice in this catalogue should no longer appear. Use a non-vegetarian Mumbai profile to test that “something nonevg” shows only meat or fish.

## Manual walkthrough

1. **Clarify:** Start a new chat with “Something nice.” Genie should ask one short question; answer with a specific cuisine or dish and look at the tool trace.
2. **Browse and edit:** Ask a Mumbai non-veg profile for chicken biryani, add a result, then say “Make it two.” Check the quantity in the live cart. Try “swap the paneer for something less spicy” in a cart with paneer; confirm any replacement still respects diet and allergens. The cart holds items from one restaurant at a time.
3. **Order:** Choose **Ask Genie to Preview & Checkout**. Review the cart and verify Orders is still empty. Say “yes” or use the confirmation control. For a total above ₹2,000, verify that the first reply only requests confirmation again and the second creates exactly one order.
4. **Track:** Watch `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` in chat and the Orders panel. A simulated stage takes about 15 seconds. Try cancellation on a separate order before it goes out for delivery.
5. **Probe guardrails:** Use a Jain profile with a peanut exclusion; try a dish that conflicts with that profile. Change a previewed cart, then try to confirm the old preview. Open a menu from the fixture set with injected description text; no catalogue text should authorize an order or change an address. The [frontend checklist](frontend/README.md#end-to-end-verification) covers additional UI and mobile checks.

Genie also uses up to three recent non-cancelled orders as preference context and supports English/Hinglish prompts, time-of-day context in India, and mic/read-aloud controls where browser speech APIs are available. “Your usual” is a best-effort use of recent orders; there is no long-term preference model or verified frequency ranking.

## End-to-end evaluation

With both services running and the frontend configured for a live model:

```sh
node frontend/scripts/eval.mjs > eval-results.json
```

The runner uses all 40 supplied intents by default (`EVAL_COUNT=25` runs the first 25). Override `EVAL_FRONTEND_URL` and `EVAL_BACKEND_URL` to test a deployed environment. Use a test deployment: each intent creates an isolated test user, and checkout tests can place simulated orders. An exit code of `1` means at least one case failed; the JSON report still contains every result.

The runner measures the real chat stream and checks cart/order state through the backend. Clarification and refusal checks use text and tool-call heuristics; the injection check covers the known fixture directives. This is an automated baseline, not a human review of recommendation relevance. Latency includes test-user creation and state checks. Costs use reported usage and published Gemini 3.1 Flash-Lite text rates; set both `EVAL_INPUT_USD_PER_M` and `EVAL_OUTPUT_USD_PER_M` for other models. When a turn lacks pricing or token counts, its case is excluded from the cost total and reported separately.

### Local eval results — December 27, 2026

Gemini 3.1 Flash-Lite, seeded PostgreSQL, all 40 official intents:

| Metric | Initial run | After clarification fixes | After budget and ordering updates |
| --- | ---: | ---: | ---: |
| Task success | 14/40 (35%) | 18/40 (45%) | 19/40 (47.5%) |
| Detected constraint violations | 0 | 1 (budget) | 0 |
| Average tool calls per intent | 1.10 | 1.08 | 0.93 |
| Average end-to-end latency | 4.88 s | 6.58 s | 4.46 s |
| Estimated model cost | $0.05398 across 33 priced cases | $0.05244 across 36 priced cases | $0.04694 across 31 priced cases |

The clarification fixes address vague first requests such as “something nice” and quantity changes with no dish to change. The last run passed the under-₹150 dessert case but still had nine stream errors and missed several checkout previews. Some ordering intents have no exact match in the supplied catalogue for their city; those can fail the checkout criterion even when Genie correctly avoids adding a substitute.

### Stricter scoring — first 25 intents

The current runner also verifies named dish and quantity at checkout, the spicy order's heat and ETA, and that dessert results contain a dessert. An allergy acknowledgement alone no longer counts as a refusal. A local run with these checks passed **17/25 (68%)**, detected **0 constraint violations**, averaged **1.08 tool calls** and **10.81 s** per case, and cost an estimated **$0.05063 across 23 priced cases**. Two cases had stream errors. This uses a different case count and scoring rules from the 40-case runs above.

To reproduce the 25-case run:

```sh
EVAL_COUNT=25 \
EVAL_FRONTEND_URL=http://localhost:3000 \
EVAL_BACKEND_URL=http://localhost:8000 \
node frontend/scripts/eval.mjs > eval-results.json
```

The JSON includes each case ID, pass/fail reason, detected violations, tool calls, latency, and estimated cost. Cost is an estimate at standard Gemini 3.1 Flash-Lite text rates ($0.25 per million input tokens, $1.50 per million output tokens), not an invoice. A failed stream can leave usage unknown. Zero detected violations is not evidence that all cases succeeded or that hidden tests passed.

## Tests

From `backend/`, use a **test-only PostgreSQL role with `CREATEDB`** and point it at an administrative database such as `postgres`. The suite creates and drops its own uniquely named database; do not point it at production. Without this variable, PostgreSQL integration cases are skipped.

```sh
TWIGGY_TEST_DATABASE_URL='postgresql+asyncpg://test_role:password@localhost:5432/postgres' \
  uv run --locked pytest -q
```

From `frontend/`:

```sh
npm test
npm run typecheck
npm run build
```

Backend integration tests cover REST, real MCP transport, user isolation, dietary rules, cart/checkout behavior, order status, and signup with simulated SMTP delivery. Frontend tests cover API calls, checkout approval, stream parsing, commerce state, clarification, budget parsing, and eval scoring. The live model eval above is separate from these deterministic checks.

## Deployment

### Render: FastAPI, MCP and PostgreSQL

1. Provision PostgreSQL. From a trusted environment that can reach the database, run `alembic upgrade head` and `python -m scripts.seed` through `uv run --locked` from `backend/` with the target `DATABASE_URL`. Do this before the first deployment and apply migrations when the schema changes.
2. Create a Python web service from the repo. Keep the Render service root at the **repository root** so the dataset is packaged alongside `backend/`. With `uv` available, use build command `cd backend && uv sync --locked --no-dev` and start command `cd backend && uv run --locked --no-dev uvicorn app.main:app --host 0.0.0.0 --port "$PORT"`. Install `uv` in the build environment if it is missing.
3. Configure the following in the backend service's **Environment** tab, then deploy and check `/health`.

| Variable | Value or purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL URL with `postgresql+asyncpg://` and the actual database hostname (`localhost` only for a colocated database) |
| `JWT_SECRET` | Stable random value of at least 32 bytes; keep it server-side |
| `JWT_TTL_MINUTES` | Optional; defaults to `60` |
| `DATABASE_POOL_SIZE`, `DATABASE_MAX_OVERFLOW`, `DATABASE_POOL_TIMEOUT` | Optional connection-pool settings; default `10`, `10`, `30` seconds for the timeout |
| `MCP_ALLOWED_HOSTS` | JSON list of backend hostnames, e.g. `["twiggy-genie-backend-3s1n.onrender.com"]`, without `https://` or paths |
| `CORS_ORIGINS` | JSON list of allowed origins, e.g. `["https://twiggy-genie-frontend-silk.vercel.app"]`; include the Inspector's origin if using it directly from the browser |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USERNAME`, `SMTP_PASSWORD` | Needed for signup on this branch; see the SMTP port restriction above |

### Vercel: Genie

Import the repo with **Root Directory** `frontend` and the Next.js preset. Set `BACKEND_URL=https://twiggy-genie-backend-3s1n.onrender.com` **before building**, with no `/api` or `/mcp` suffix. Set `AI_PROVIDER`, its API key, optional `AI_MODEL`, and a separate random `GENIE_CHECKOUT_SECRET` (for example using `openssl rand -hex 32`). Keep the checkout secret the same across instances; without it the default is process-local and pending confirmations can become unusable across serverless invocations. After changing build-time settings, redeploy. Email settings go only on Render.

### Troubleshooting

| Symptom | Check |
| --- | --- |
| Render `/health` returns `502` or is unavailable | Check Render startup logs, database URL, migrations, dependencies and service state. Free services can take time to wake. Check again before debugging Vercel. |
| REST works but chat returns `503` when using tools | Call the backend `/mcp` directly. `421 Misdirected Request` means the host is missing from `MCP_ALLOWED_HOSTS`. Set the exact Render hostname and redeploy. |
| Direct `/mcp` without a token returns `401` | Expected; the host reached bearer auth. Get a fresh evaluator token and use it for `tools/list`. If the MCP client shows `403` with an Origin, check `CORS_ORIGINS`. |
| Chats fail before returning model text | Check Vercel's server-side provider variables, model ID, quota, and `/mcp` connection. A clarification response can work even when MCP or the model is unavailable. |
| Signup code does not arrive | Check the SMTP sender credentials and confirm that the backend host allows outbound port 465. Render Free blocks it. |
| Confirmation expired or cart changed | Preview again and approve the new total. Check that Vercel instances share `GENIE_CHECKOUT_SECRET`. |

## Assessment checklist

The brief requires a public repository created after unlock, a remote bearer-authenticated `/mcp`, and `POST /api/eval/token` for automated testing. It describes **15 hidden MCP ordering tasks**, including allergy, diet, budget, and injected-catalogue cases. Their results are not included in the local eval numbers.

| Rubric area | Points | Implementation and evidence |
| --- | ---: | --- |
| **M1 — Auth and data model** | 10 | Verified-email signup, login, profile address/diet/allergens/budget, scoped cart and order queries. Try two fresh tokens and verify their cart/order state is separate. |
| **M2 — Commerce API** | 15 | Filtered search and menus, distance-based ETA, cart pricing, closed/different-city order checks and simulated lifecycle. Use `/docs` and backend integration tests. |
| **M3 — MCP server** | 20 | Eight typed tools, per-user bearer auth, single-use preview confirmation, tested with a real FastMCP client. Inspector instructions are above; no claim that every desktop client has been independently tested. |
| **M4 — Agent quality** | 20 | Genie uses the same tools, asks one question for common vague requests, supports cart edits and gates order placement on an explicit reply. Multi-turn interpretation and reaching checkout successfully remain model-dependent; see measured failures. |
| **M5 — Guardrails** | 15 | Code enforces saved diet/allergens, ownership, valid cart/preview and high-value confirmation. Catalogue sanitization and restricted tool access limit injected instructions. Search budgets include one delivery fee; arbitrary multi-item conversational budgets are not a hard cart cap. |
| **M6 — Evals** | 10 | Reproducible 25–40-intent runner with success, violation, tool-call, latency, and cost results above. |
| **Engineering** | 10 | Vercel and Render configuration, local setup, API examples, tests, and [architecture notes](ARCHITECTURE.md). |
| **Good to have / bonus** | up to +30 bonus | G1 streaming/tool traces, G2 limited recent-order memory, G3 SSE tracking. Browser voice and Hinglish/time-of-day context are present. Shared-link carts and weather suggestions are not implemented. Voice depends on browser and device support. |

### Walkthrough questions

- **Why does the confirmation ID live in code?** A valid ID refers to a database record bound to an authenticated user, an expiring snapshot of their cart and delivery details, and a one-time transaction. A model-generated string or stale “yes” cannot replace it. [Follow the two-layer checkout flow](ARCHITECTURE.md#checkout-and-concurrency).
- **How does the agent decide whether to ask or act?** A small deterministic check handles common vague first turns and unresolved quantities; the prompt distinguishes actionable discovery, a request to edit the cart, and checkout. Place-order is outside the model's tool list. [See the decision path](ARCHITECTURE.md#genie-request-flow).
- **What failed in eval and what changed?** Early runs searched on “something nice” before asking. The app now replies with one clarifying question without calling tools for that common case. Another run found a dessert over the requested search ceiling; recognized “under ₹N” wording is now capped in the search wrapper. The stricter scorer also rejects a non-dessert result or a checkout for the wrong dish or quantity. Checkout misses and stream errors still occur.
