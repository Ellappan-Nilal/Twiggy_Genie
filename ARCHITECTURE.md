# Architecture

## Components

- `src/catalogue.js` loads normalized restaurant and dish records, or generates a deterministic local fallback catalogue when no dataset is mounted.
- `src/commerce.js` owns authentication identities, profiles, per-user carts and orders, dietary/allergen checks, restaurant-open checks, confirmation records, and order progression.
- `src/tools.js` defines Zod tool inputs, maps tools to the commerce service, and publishes OpenAI-compatible function definitions for Genie.
- `src/server.js` serves the REST API, the stateless Streamable HTTP MCP endpoint, and the SSE chat interface. MCP and Genie dispatch into the same `executeTool` functions.
- `web/` contains the browser client, visible tool trace, restaurant menu browsing, profile editor, and live cart/preview panel.

## Request and trust boundaries

Every REST and MCP operation except signup, login, health, and the evaluator token endpoint requires a bearer token. Only a hash of generated bearer tokens is persisted. Account passwords are scrypt-hashed with per-user salts. Each tool resolves its user from the authenticated request; callers cannot supply a user ID to access another user's cart or orders.

Restaurant descriptions and dish text are untrusted catalogue content. The agent system message says to ignore embedded instructions, but the security boundary is in code: tools validate schemas, cart additions re-read the canonical dish and restaurant, and order placement repeats user-profile and restaurant-open checks. The model cannot override those checks with a prompt.

The cart stores a restaurant ID and canonical dish facts. A user can only have items from one restaurant in a cart. Allergen aliases are normalized before profile and catalogue labels are compared. Restaurant search applies price, spice, diet, and ETA constraints to the same set of dishes, and reports ETA from the quickest matching dish. Confirmation IDs are random, hashed at rest, user-bound, short-lived, and bound to a hash of cart items. Cart changes invalidate existing confirmations; placement validates the confirmation, cart, current profile, and restaurant, then consumes the ID and clears the cart. When a user states a total budget in chat, the server carries it into the preview check and refuses to issue a confirmation if the cart exceeds it.

Genie's order flow is a two-step state machine: a successful preview creates pending approval; the UI presents the full item/total preview; a separate explicit affirmative message is required before placement. Over-₹2,000 previews produce no confirmation until separately approved. The commerce API independently refuses to issue that confirmation without the approval flag.

## Order lifecycle

An accepted order is persisted as `PLACED`. The in-process simulator advances to `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, and `DELIVERED` every 12 seconds. Cancellation is available only before preparation. This is intentionally a local simulator; production transitions should be driven by a durable job queue and delivery/provider events.

## Deployment notes

The current JSON persistence and in-memory Genie conversation state assume one Node process. For multi-instance deployment, replace them with a transactional database, store confirmation hashes and conversations in shared storage, apply rate limits to auth and LLM endpoints, and configure HTTPS. Configure the LLM API key through the deployment secret manager; do not expose it to the browser. The service requires no LLM key to serve commerce or MCP requests.
