# Twiggy Genie

Twiggy is a food-ordering demo with a Next.js chat interface and a FastAPI/PostgreSQL backend. Genie searches the same catalogue and uses the same cart and order services exposed through MCP.

## Try it

1. Follow the [backend setup](backend/README.md#postgresql-setup) to migrate and seed PostgreSQL, then start FastAPI.
2. Follow the [frontend setup](frontend/README.md#run-locally) to configure the model provider and start Next.js.
3. Open <http://localhost:3000> and choose **Try a demo**. Demo accounts and automated tests don't require signup email or SMTP.

For an external MCP client, use Streamable HTTP at `http://localhost:8000/mcp`. Get a fresh test user's token:

```sh
curl -fsS http://localhost:8000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"jain","allergens":["peanut"],"city":"Pune","budget":500}'
```

Configure the MCP client to send `Authorization: Bearer <token>`. Use the deployed backend base URL in place of `http://localhost:8000` for a remote client.

## Catalogue search

The original seed data, IDs and dietary fields are preserved. Checked-in [dish metadata](backend/src/app/services/dish_metadata.py) associates common dish names with categories, supported flavors and spelling aliases. Portion variants share the same tags. REST and MCP support `category` and `flavor` filters; `query` searches dish names and aliases. For example, try “rawa upma,” “something tangy,” and “a Jain dessert.”

Tags apply only to search. Unknown dish names receive no inferred tags, and diet and allergy checks use the original safety fields.

For a quick manual check, use a vegetarian Bengaluru profile without a peanut exclusion. “Rawa upma” should find Rava Upma; “something tangy for lunch” should find Lemon Rice with a **Tangy** label. Set a peanut exclusion and repeat the tangy search: the Lemon Rice in this catalogue should no longer appear. Use a non-vegetarian Mumbai profile to test that “something nonevg” shows only meat or fish.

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

## Deployment

The URLs above are for local testing. A public grader needs the deployed app URL and the public backend base URL, which serves both `/mcp` and `/api/eval/token`. Deploy FastAPI with a seeded PostgreSQL database, set `JWT_SECRET`, `MCP_ALLOWED_HOSTS`, and `CORS_ORIGINS`, and check `/health`. Before building Next.js, set its `BACKEND_URL` to the deployed backend and configure a stable `GENIE_CHECKOUT_SECRET`. See the [backend settings](backend/README.md#service-configuration) and [frontend settings](frontend/README.md#run-locally).
