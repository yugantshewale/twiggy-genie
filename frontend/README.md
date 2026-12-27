# Twiggy Genie

The Next.js frontend for Twiggy’s FastAPI and FastMCP food-ordering backend. Genie streams chat and tool actions, checks your food preferences, and keeps the cart and live order tracking in sync.

## Run locally

1. Install Node.js **22.18 or later**. Follow the [backend setup](../backend/README.md) to configure PostgreSQL, migrate, seed the catalogue, and run FastAPI. Check that `http://localhost:8000/health` reports `status: ok`.
2. From the repository root:

   ```sh
   cd frontend
   npm ci
   cp .env.example .env.local
   ```

3. Edit `.env.local`:

   | Variable | Value |
   | --- | --- |
   | `BACKEND_URL` | `http://localhost:8000` by default. Use a FastAPI base URL reachable from the Next.js server, without `/api` or `/mcp`. |
   | `AI_PROVIDER` | `google` (default) or `groq`. |
   | `GOOGLE_GENERATIVE_AI_API_KEY` | Required for Google chat. Default model: `gemini-2.5-flash`. |
   | `GROQ_API_KEY` | Required for Groq chat. Default model: `llama-3.3-70b-versatile`. |
   | `AI_MODEL` | Optional model ID override. Choose a model that supports tool calling. |
   | `GENIE_CHECKOUT_SECRET` | Optional locally. For deployment, generate a random secret, e.g. with `openssl rand -hex 32`, and use the same value across all Next.js instances. If unset, the signing key is process-local and outstanding previews become invalid when that process restarts. |

4. Run `npm run dev` and open [localhost:3000](http://localhost:3000). Pick a **Demo Profile** to start without an email account. Login, profiles, and the REST-backed cart work without a model key; chat requires the selected provider’s key.

Run `npm test` for frontend tests or `npm run typecheck` for TypeScript. To run the production build:

```sh
npm run build
npm run start
```

Set `BACKEND_URL` before building so Next.js generates the correct `/api/backend/*` rewrites. Secrets stay in server-side environment variables. The browser session stores the FastAPI Bearer token in local storage and sends it explicitly to the same-origin REST proxy and `/api/chat`; sign-out removes it.

## End-to-end verification

Use a seeded local backend and an isolated demo account for order tests.

- [ ] **Auth and profile:** Try signup, login, and a demo persona. Change the delivery city, address, diet, allergens, and budget. Reload and check that the safety pill and drawer show the saved values.
- [ ] **Chat and tool trace:** Ask “I’m hungry” and check that Genie asks one question. Then ask for a specific meal under a budget with a delivery time. Check the streamed result, expand the tool trace, and try stopping a response. Repeat with a Hinglish prompt.
- [ ] **Guardrails:** Use the Strict Jain + Peanut Allergy persona and request food that conflicts with that profile. Check that the unsafe option cannot be added, Genie explains the block, and it offers alternatives.
- [ ] **Cart:** Add a dish from an inline card, then use `+`, `−`, and Remove. Check that counts and totals update before a quantity request completes. Ask Genie to change a quantity and confirm that the panel updates in the same conversation.
- [ ] **Checkout:** Click **Ask Genie to Preview & Checkout**. Check the items, delivery fee, ETA, total, confirmation ID, and expiry. An order over ₹2,000 must remain unplaced after the first confirmation; click **Confirm Again** and check for exactly one order. Try editing the cart after another preview and check that a fresh preview is required.
- [ ] **Tracking and cancellation:** Watch the inline tracker and Orders tab show the same updates through **Delivered**. On this backend the demo status advances about every 15 seconds. Place a separate order to test cancellation before dispatch; verify **Cancel Order** is disabled after **Out for delivery**.
- [ ] **Mobile and recovery:** On a phone, test portrait and landscape, the keyboard with the composer and profile fields open, both drawers, and horizontal dish-card scrolling. In browser developer tools, slow down the first cart request to see the skeleton and block it to exercise **Refresh cart**. If a route render fails, use **Try again** or **Reload Twiggy**; if a card fails, its trace and the composer should remain available. Check that the mic and read-aloud controls only appear where supported. For microphone testing on a phone, use HTTPS.

If sign-in or catalogue requests fail, check FastAPI’s `/health` and `BACKEND_URL`. If chat alone fails, check the provider key, model ID, and the backend’s `/mcp` availability.
