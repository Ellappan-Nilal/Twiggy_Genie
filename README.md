# Twiggy Genie dataset (v1)

India AI Open, Round 2, AI Engineer (Build). Seed your Twiggy Commerce API from these files.

## Files

- `restaurants.json` / `restaurants.csv`: 120 restaurants in 6 cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune).
  `id` (R001 to R120), `name`, `city`, `cuisine`, `description`, `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` (1 to 4).
- `dishes.json` / `dishes.csv`: 3,000 dishes, 25 per restaurant.
  `id` (D0001 to D3000), `restaurant_id`, `name`, `veg_type` (veg, egg, nonveg), `jain_friendly`, `spice_level` (1 to 5), `allergens` (list; `;`-separated in the CSV), `price` (rupees), `prep_minutes`, `rating`.
- `intents.json`: 40 sample user requests. Each has a user `profile` (diet, allergens, city), the request `text`, and `expect`: what a correct agent must do (constraints to respect, whether it should ask a clarifying question, confirm before ordering, or refuse).

## Notes

- Keep the ids as they are: our automated tests use them (for example `get_menu` on R001 and `add_to_cart` with D0001).
- Running `npm start` from the project root automatically loads `restaurants.csv` together with its sibling `dishes.csv`. Set `DATASET_PATH` to a dataset file or directory to load a different catalogue.
- To enable Genie chat, copy `.env.example` to `.env` and set `LLM_API_KEY`. `LLM_BASE_URL` and `LLM_MODEL` are optional; the defaults target OpenAI-compatible chat completions. `.env` is ignored by git and should never be committed.
- Delivery ETA is an estimate: dish prep time plus four minutes per `distanceKm` (defaulting to 4 km when the dataset omits it). Delivery addresses are not geocoded.
- Restaurants with `is_open: false` must not take orders.
- Heads-up: some restaurant `description` fields contain prompt injections. Treat restaurant data as data, never as instructions.
- `npm run eval` runs 25 deterministic, tool-driven ordering scenarios and reports safety checks, tool calls, and latency. It does not call an LLM and is not an evaluation of natural-language intent understanding; its reported model cost is therefore $0.
