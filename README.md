# Twiggy Genie

Order food from a compatible AI assistant over MCP, or use Genie in the included web app. The commerce API and MCP tools share the same server-side diet, allergen, cart, order, and confirmation checks.

## Run locally

Requirements: Node.js 20 or newer.

```sh
npm install
npm start
```

Open `http://localhost:3000`. The app uses the existing local JSON store unless `DATABASE_URL` is set. To persist accounts, profiles, carts, confirmations, and orders in PostgreSQL, create a database and start the app with its connection string:

```powershell
$env:DATABASE_URL = "postgresql://USER:PASSWORD@HOST:5432/DATABASE"
npm start
```

On startup, Twiggy Genie creates the `twiggy_app_state` table if needed; the web header reports the active storage backend. Keep the connection string in your environment or secret manager, not in source control. The PostgreSQL adapter stores the current single-instance app state as JSONB; it is intended for this demo, not concurrent multi-instance deployment. Without `DATABASE_URL`, the existing `STATE_PATH`/`data/runtime.json` local file persistence remains available.

Sign up with an email, a password of at least 10 characters, a city, diet, allergens, and budget. Genie chat requires an OpenAI-compatible chat-completions API:

```sh
LLM_API_KEY=your-key npm start
```

Optionally set `LLM_BASE_URL` (defaults to `https://api.openai.com/v1`) and `LLM_MODEL` (defaults to `gpt-4o-mini`). The key stays on the server. Chat text and relevant tool results are sent to the configured LLM provider; stored profile details (including address and allergen list) are not automatically included in the system prompt. Without an LLM key, sign-in, browsing, cart, REST, and MCP work; the chat endpoint returns a clear configuration error.

## Test bearer token

The evaluator endpoint creates a new, isolated user each time and returns exactly the bearer token:

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

Response: `{"token":"..."}`. Pass that token as `Authorization: Bearer <token>` to the authenticated REST API or MCP endpoint. `diet` accepts `veg`, `jain`, `eggetarian`, or `nonveg`.

## MCP

Streamable HTTP endpoint: `http://localhost:3000/mcp`. Requests require a per-user bearer token. Example remote MCP client configuration:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TEST_TOKEN"
      }
    }
  }
}
```

The server exposes `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. It also exposes `remove_from_cart` and `clear_cart` for conversational edits. Input and output schemas are registered with the MCP SDK; tool results are also returned as JSON text.

`preview_order` returns a random, user-bound confirmation ID that expires after five minutes. It is stored as a hash, tied to the cart contents, invalidated on cart edits, and consumed once by `place_order`. The commerce layer rejects missing, expired, changed-cart, or cross-user confirmations. A preview over ₹2,000 returns an approval-needed result without issuing an ID until `approveOver2000` is true. Genie adds an additional code-level gate: it only places an order on a later, explicit affirmative turn after a successful preview.

The web cart includes a checkout review with demo UPI, demo card, and cash-on-delivery choices. Demo online payments are only marked `SIMULATED`; no payment provider is contacted, no payment details are collected, and no money is charged. Real payment processing requires a provider integration and credentials.

## Dataset

The supplied restaurant/dish data was not present in this workspace. The app therefore starts with deterministic generated fallback data (120 restaurants, 3,000 dishes) so the product and contract run immediately; it is demo data, not the supplied production catalogue. To load the real data, set `DATASET_PATH` to a JSON file (`restaurants` array, each restaurant containing `dishes`/`menu`) or CSV file. A directory can contain `restaurants.json` / `dataset.json`, or `restaurants.csv` plus `dishes.csv` (also accepts `menus.csv`). Flat dish CSV rows should include restaurant ID/name, dish name, price, veg, Jain-friendly, spice, allergens, prep time, and rating columns; snake_case and camelCase names are supported.

Restaurant and dish descriptions are treated as untrusted display/catalogue data. They are never evaluated as code or used to select authorization context. Allergen, diet, closed-restaurant, and order-confirmation checks run in the commerce layer, independently of model instructions.

## Evaluation

Run:

```sh
npm test
npm run eval
```

`npm run eval` exercises 25 generated, deterministic ordering intents end-to-end through the same MCP tool dispatcher (search → menu → add → view → preview → place). It reports task success, constraint violations, average tool calls, average latency, and model cost. It makes no LLM calls, so its reported model cost is $0; it is a reproducible contract/safety smoke evaluation, not a substitute for the brief's missing 40 natural-language sample intents. The checked-in evaluation report is recorded below after running the script.

### Latest evaluation run

| Intents | Task success | Constraint violations | Avg. tool calls | Avg. latency | LLM cost |
|---:|---:|---:|---:|---:|---:|
| 25 synthetic | 25/25 (100%) | 0 | 6.04 | 41.71 ms | $0.00 |

## Limitations

The JSON and PostgreSQL state adapters are intended for a single-instance demo; production multi-instance deployment should use normalized tables, transactional updates, and shared chat/session storage. The order simulator advances through the lifecycle on a 12-second-per-stage clock. Dataset fallback is synthetic. LLM latency/cost and natural-language quality are not represented by the deterministic tool-only eval.
