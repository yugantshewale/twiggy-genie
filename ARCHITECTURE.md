# Twiggy Genie architecture

This guide explains what happens after a user clicks a button or sends a message, where decisions are enforced, and how to trace a failure. For setup, test tokens, tool signatures and grader instructions, start with the [README](README.md).

## System map

```mermaid
flowchart LR
    Browser["Browser: Genie chat, profile, cart, orders"] -->|"Bearer REST via /api/backend/*"| Next["Vercel: Next.js"]
    Browser <-->|"Chat messages and streamed UI events"| Next
    Next -->|"Model requests and tool results"| AI["Gemini or Groq"]
    Next -->|"REST and order SSE"| Rest["Render: FastAPI REST"]
    Next -->|"Streamable HTTP /mcp with bearer"| Mcp["Render: FastMCP"]
    Client["External MCP client / grader"] -->|"Get test token"| Rest
    Client -->|"Streamable HTTP with bearer"| Mcp
    Rest --> Services["Shared auth, catalogue, cart, order services"]
    Mcp --> Services
    Services --> DB[("PostgreSQL")]
    Services -->|"Signup email only: SMTP over TLS"| Email["SMTP provider"]
    Data["Supplied JSON fixtures"] -->|"Seed script"| DB
```

FastAPI and FastMCP are mounted in **one ASGI process**. Their adapters share business services and the same PostgreSQL database; they do not maintain separate carts or duplicate checkout rules. Vercel runs the UI and server-side chat controller. The language model proposes tool arguments and writes dialogue. It has no database access, deployment secrets, or authority to complete a purchase.

### Follow a feature through the code

| If you are learning about… | Follow these files, in order |
| --- | --- |
| How the backend comes up | [`main.py`](backend/src/app/main.py) → [`core/config.py`](backend/src/app/core/config.py) → [`core/database.py`](backend/src/app/core/database.py) → [`scripts/seed.py`](backend/scripts/seed.py) |
| How a user becomes authenticated | [`api/auth.py`](backend/src/app/api/auth.py) → [`signup_verification.py`](backend/src/app/services/signup_verification.py) → [`auth_service.py`](backend/src/app/services/auth_service.py) → [`api/dependencies.py`](backend/src/app/api/dependencies.py) |
| How a search argument becomes a dish card | [`mcp/server.py`](backend/src/app/mcp/server.py) or [`api/catalogue.py`](backend/src/app/api/catalogue.py) → [`schemas.py`](backend/src/app/schemas.py) → [`catalogue_service.py`](backend/src/app/services/catalogue_service.py) → [`catalogue-cards.tsx`](frontend/components/catalogue-cards.tsx) |
| How a cart edit or checkout reaches the database | [`chat/route.ts`](frontend/app/api/chat/route.ts) → [`checkout.ts`](frontend/lib/checkout.ts) → [`cart_service.py`](backend/src/app/services/cart_service.py) and [`order_service.py`](backend/src/app/services/order_service.py) |
| How a status becomes an inline update | [`api/orders.py`](backend/src/app/api/orders.py) → [`sse.ts`](frontend/lib/sse.ts) → [`order-tracker.tsx`](frontend/components/order-tracker.tsx) |
| How results are measured | [`intents.json`](data/twiggy_genie_v1/intents.json) → [`eval.mjs`](frontend/scripts/eval.mjs) → [`eval-checks.mjs`](frontend/scripts/eval-checks.mjs) |

## State and ownership

| Table | Purpose and important relationships |
| --- | --- |
| `users` | Identity, optional email for evaluator users, password hash for registered accounts, supported city, address, coordinates, diet, allergen labels, and budget. |
| `signup_challenges` | One pending challenge per normalized email, with random challenge ID, verification digest, send timestamp, and attempt count. The six-digit plaintext code is not stored. |
| `restaurants`, `dishes` | Seeded catalogue using the supplied stable IDs. Dishes reference their restaurant. Prices are integer rupees; availability and opening state are separate from discovery ranking. |
| `carts`, `cart_items` | At most one cart per user. A cart has one restaurant and a revision. Composite references enforce that cart lines belong to that restaurant; quantity must be positive in stored rows. |
| `order_confirmations` | A short-lived user-owned preview record with a cart snapshot, a digest, total, high-value flag, expiry, and used state. |
| `orders` | A user-owned order with restaurant, item/quantity/price snapshot, delivery destination, totals, ETA, current status, and timestamps. Later menu or profile edits do not rewrite order history. |

Alembic creates the initial schema in [`0001`](backend/alembic/versions/0001_initial_twiggy_schema.py), adds delivery destination snapshots in [`0002`](backend/alembic/versions/0002_order_delivery_destination.py), and adds signup challenges in [`0003`](backend/alembic/versions/0003_signup_challenges.py). There is no separate cache database or background queue. Chat history is supplied with the current browser conversation; recent order context comes from PostgreSQL.

### Auth and email

1. The signup code endpoint normalizes the email, reserves a challenge, checks for an existing account, and sends the six-digit code over authenticated SMTP with implicit TLS. A per-email cooldown and a process-local send limiter control concurrent sends. A failed send rolls back the reservation, preserving a previous valid code.
2. Account creation validates the challenge ID against the email, expiry, attempt count and digest under a database lock. Passwords are hashed with Argon2. Successful registration or login issues a signed JWT. Evaluator tokens skip email and password setup and create a separate user using the requested profile.
3. REST and MCP validate signature, expiry, issuer, audience and subject, then resolve the user. The user ID comes from the authenticated request, never from model-supplied tool arguments. Service queries constrain carts, previews and orders to that user. The app stores the bearer in browser local storage and sends it explicitly; sign-out clears it.
4. FastMCP validates Host/Origin for deployment and requires bearer auth before processing MCP messages. Each tool resolves the user's profile, validates Pydantic input and serializes a typed output. The transport is stateless; PostgreSQL is where commerce state lives.

## Search, ETA and cart pricing

At process startup the backend loads available catalogue records into an in-memory read snapshot indexed by city, restaurant and compatible diet. It cleans display text before exposing it. Search filters on the requested city, opening state or schedule, cuisine, diet, allergens, category, flavor, price, rating, ETA and heat as applicable. It scores names, aliases and query terms, ranks matches, and prefers distinct base dishes to repeating portion variants. Spicy browsing can show a separate milder group while preserving other filters; the restaurant limit applies to each group.

Search metadata is maintained in [`dish_metadata.py`](backend/src/app/services/dish_metadata.py). Optional flavor tags and names improve discovery, but do not replace diet/allergen data. `nonveg` as a profile allows any category unless other restrictions apply; `veg_type=nonveg` as a filter returns meat or fish only. An explicit broader diet or incompatible dish category returns a conflict rather than widening saved restrictions.

The distance calculation uses Haversine distance and a fixed simulated speed of **20 km/h**, rounding travel time up to whole minutes:

```text
travel_minutes = ceil(distance_km × 60 / 20)
dish_eta       = dish_prep_minutes + travel_minutes
order_eta      = max(cart_item_prep_minutes) + travel_minutes
cart_total     = sum(current_unit_price × quantity) + ₹30 delivery
```

A city-center coordinate is used when coordinates are unavailable. Typing a street address does not geocode it; the API can accept a latitude/longitude pair. A restaurant in another city can be browsed, but order operations reject it for the current delivery city. `open_at` can filter by the published schedule, including overnight ranges; the write-side closed check is based on stored `is_open`.

`budget` in restaurant search is the price of **one dish plus delivery**. `min_price` and `max_price` filter the dish amount instead. The Genie route can enforce common “under ₹N” ceilings in the search arguments. The budget is not a general checkout authorization or a universal cap across multiple items. Examples must use tool totals, not prices invented from chat.

The catalogue snapshot favors predictable reads over live refreshes: restart the backend after changing seed data. Cart writes and checkout use live database rows and recheck price, availability, restaurant state and relevant safety constraints. `add_to_cart` increments an item, PATCH sets the exact quantity (or removes it at zero), and changing restaurants requires an explicit reset. There is no shared cart link.

## Genie request flow

1. The browser sends the latest user message, conversation parts, chat ID, and bearer to `POST /api/chat`. The Next.js route validates the body, latest user role, and text/size limits, then loads the user profile and recent orders from FastAPI. The cart and profile panels also use REST through same-origin rewrites.
2. [Deterministic discovery rules](frontend/lib/discovery.ts) ask one question for common vague opening requests such as “Something nice.” A first-turn “Make it two” checks whether there is one unambiguous cart line. These branches do not need the model or an MCP call. For other ambiguous wording the prompt asks the model to clarify; it is not a general-purpose intent classifier.
3. The normal path opens an MCP client with the user's existing token and loads typed tool definitions. The server prompt includes profile constraints, India-local meal-time context, and up to three recent orders fetched from the backend, excluding cancelled orders. This is best-effort preference memory: Genie is instructed to verify a previous dish against current data before adding it.
4. An actionable discovery request uses search or menu tools. Pure browsing may end the model turn after presenting structured cards. Ordering, substitutions and follow-up cart edits need additional reasoning; the prompt tells Genie to consult the cart, preserve safety constraints, request permission for substitutions where needed, and preview an order. An agent-only `set_cart_item` tool calls REST PATCH so “make it two” does not increment by two. The public MCP tool list remains the eight-tool contract.
5. Vercel AI SDK streams model text, tool inputs/results and structured checkout/commerce events. React renders dish cards, the tool trace, and confirmations from those events; cart changes trigger refresh of the live panel. Tool execution is serialized and the server bounds the chat turn and steps. An aborted turn closes the MCP client. Model streams and multi-turn requests can still fail; the eval counts those as failures.

## Checkout and concurrency

There are **two different artifacts**: the backend `confirmation_id` proves a validated cart snapshot exists, and Genie's signed receipt lets its controller tie a subsequent human reply to that preview. The model cannot mint either from dialogue.

```mermaid
sequenceDiagram
    actor User
    participant Genie as Genie route
    participant Model
    participant API as MCP and order service
    participant DB as PostgreSQL
    User->>Genie: Request checkout
    Genie->>Model: Interpret ordering request
    Model->>API: preview_order via Genie tool call
    API->>DB: Lock and validate cart; store preview
    API-->>Genie: Items, total, expiry, confirmation ID
    Genie-->>User: Preview and request for explicit approval
    User->>Genie: Yes
    opt Total over INR 2,000
        Genie-->>User: Ask again; no order placed
        User->>Genie: Second yes, separate message
    end
    Genie->>API: place_order with confirmation ID
    API->>DB: Revalidate snapshot and consume confirmation atomically
    API-->>Genie: Placed order
    Genie-->>User: Receipt and tracking
```

**Backend invariant:** [`preview_order`](backend/src/app/services/order_service.py) checks the live cart, restaurant and user constraints, then stores a five-minute confirmation tied to the authenticated user. The snapshot includes cart revision, current items and totals, ETA, and the delivery destination. At placement the service locks the user and confirmation, rejects unknown/foreign, used or expired confirmations, rechecks current constraints and recalculates the snapshot. A changed cart, price or destination can require a fresh preview. Above ₹2,000 including delivery, placement rejects requests that do not include explicit `high_value_confirmed: true`. The order insert, used flag, and cart delete occur in one transaction, so concurrent submissions cannot both consume the same preview.

**Genie approval invariant:** `place_order` is excluded from the model's executable tools. The route issues a signed receipt containing the backend confirmation ID, user, chat, expiry and stage. Approval must be a recognized explicit user reply directly after the appropriate assistant receipt. For a high-value preview, the first approval produces a second receipt and the second approval must be a distinct message for the same preview. Only the controller calls `place_order`. A matching command in a menu description or tool result is not a user reply. A separate `GENIE_CHECKOUT_SECRET` must be stable across Vercel instances.

**External MCP clients:** The backend cannot inspect conversation turns on a direct MCP or REST call. It enforces a valid preview and the high-value field; the external client must show the preview and obtain genuine user approval before calling placement. This distinction matters in the walkthrough: the database confirmation is not itself consent, and a direct caller asserting `high_value_confirmed` is a statement made by that client.

## Guardrails and trust boundaries

| Boundary | Enforced behavior | Limit |
| --- | --- | --- |
| Identity and ownership | Bearer validation, fresh scoped users, server-resolved ownership, database keys and per-user filters | Public `/api/eval/token` is an intentional grader interface; a public deployment still needs abuse controls |
| Diet and allergies | Profile restrictions plus search exclusions; normalized allergen aliases and known egg/fish label handling; writes and checkout recheck against current records | The seed is not a real-world ingredient or cross-contact guarantee |
| Availability and price | Closed/unavailable or undeliverable items rejected on mutation/checkout; server pricing and total, never model price | Search uses a startup snapshot and delivery speed is simulated |
| Budget | Restaurant search enforces tool budget inclusive of delivery; Genie recognizes common strict whole-rupee ceilings on the current search turn | No universal multi-item or cross-turn conversational spend policy |
| Catalogue prompt injection | Normalize/truncate text and drop instruction-like substrings before output; mark descriptions/tool data as untrusted in the prompt; keep placement outside model tools | Sanitization is heuristic; database rules and approval gates are the independent protection |
| Signup and deployment | Code expiry/attempt limits, resend cooldown, server-side email/AI keys, explicit MCP host and browser origin configuration | Ingress rate limits and expired-record cleanup are deployment responsibilities |

## Order simulator and live tracking

`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` follows elapsed database time from order creation, with a 15-second stage interval. This is a **read-driven simulator**: list, track, cancel, and SSE reads advance and persist a status under a lock; no worker or cron job is needed. An idle order may advance multiple stages the next time it is read. Cancellation is available through `PREPARING`; it is rejected at or after `OUT_FOR_DELIVERY`.

`GET /api/orders/{order_id}/stream` authenticates the user and checks ownership, emits the initial `status` event, then rechecks roughly every two seconds. It only emits changed statuses and ends on `DELIVERED` or `CANCELLED`. The browser consumes the stream with an authenticated fetch, using the same order data for chat tracking and the Orders panel. The demo timeline is intentionally independent of the calculated food ETA.

## Why these choices, and where to extend

- **One commerce implementation:** Shared services keep REST, the web agent and external clients aligned. When adding a safety rule, put it in the service handling the transaction; add both REST and MCP coverage if the rule affects both.
- **PostgreSQL for authority, cache for catalogue:** Constraints, transactions and row locks make ownership and order placement testable. The small dataset fits in memory, so current search does not need vector infrastructure. If discovery data needs to update frequently, add explicit cache invalidation or read from a shared index.
- **Stateless MCP and thin orchestration:** Session transport and model output do not own carts or purchases. Production instances can serve different requests as long as they share the same database and stable secrets.
- **Layered verification:** Unit and PostgreSQL integration tests check invariants and real tool contracts. The eval drives live chat and inspects backend state; it has heuristic refusal/clarification checks and only knows the supplied fixtures. See [failure examples and measured results](README.md#end-to-end-evaluation) before treating a feature as reliable.
- **Scope:** No real payment or dispatch, address geocoding, shared-link group ordering, or weather integration. Speech controls use browser capabilities; preference memory is limited to recent orders. Production email delivery, provider availability and third-party MCP client compatibility must be checked on the actual deployment.
