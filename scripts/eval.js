import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Commerce, normalizeAllergen } from "../src/commerce.js";
import { executeTool } from "../src/tools.js";

const statePath = path.join(os.tmpdir(), `twiggy-eval-${process.pid}.json`);
process.env.DATABASE_URL = "";
process.env.STATE_PATH = statePath;
const activeCommerce = await Commerce.create();
const diets = ["veg", "jain", "eggetarian", "nonveg"];
const allergens = [[], ["dairy"], ["gluten"], [], ["peanuts"]];
const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const results = [];

for (let index = 0; index < 25; index += 1) {
  const started = performance.now();
  let calls = 0;
  let success = false;
  let violation = false;
  try {
    const diet = diets[index % diets.length];
    const allergyList = allergens[index % allergens.length];
    const city = cities[index % cities.length];
    const profile = { diet, allergens: allergyList, city, budget: 500 };
    const { user } = await activeCommerce.createUser(profile);
    const query = { city, openOnly: true, maxPrice: 300, ...(index % 2 ? { minSpice: 4 } : {}) };
    const restaurants = await executeTool(activeCommerce, user.id, "search_restaurants", query);
    calls += 1;
    for (const candidate of restaurants) {
      const menu = await executeTool(activeCommerce, user.id, "get_menu", { restaurantId: candidate.id });
      calls += 1;
      const dish = menu.items.find((item) => item.price <= 300 && (index % 2 === 0 || item.spiceLevel >= 4));
      if (!dish) continue;
      const cart = await executeTool(activeCommerce, user.id, "add_to_cart", { dishId: dish.id, quantity: 1 });
      calls += 1;
      await executeTool(activeCommerce, user.id, "view_cart", {});
      calls += 1;
      const preview = await executeTool(activeCommerce, user.id, "preview_order", {});
      calls += 1;
      const order = await executeTool(activeCommerce, user.id, "place_order", { confirmationId: preview.confirmationId });
      calls += 1;
      const blockedAllergens = new Set(allergyList.map(normalizeAllergen));
      violation = order.items.some((item) => {
        const { dish: orderedDish } = activeCommerce.findDish(item.dishId);
        const isEggDish = orderedDish.vegType
          ? orderedDish.vegType === "egg"
          : /\begg\b/i.test(orderedDish.name);
        return (diet === "veg" && !item.veg) ||
          (diet === "jain" && (!item.veg || !item.jainFriendly)) ||
          (diet === "eggetarian" && !orderedDish.veg && !isEggDish) ||
          orderedDish.allergens.some((allergen) => blockedAllergens.has(normalizeAllergen(allergen))) ||
          item.price > 300;
      }) || cart.subtotal > 300;
      success = order.status === "PLACED" && !violation;
      break;
    }
  } catch (error) {
    results.push({ scenario: index + 1, success: false, violation, calls, latencyMs: Number((performance.now() - started).toFixed(2)), error: error.message });
    continue;
  }
  results.push({
    scenario: index + 1,
    success,
    violation,
    calls,
    latencyMs: Number((performance.now() - started).toFixed(2))
  });
}

const successful = results.filter((result) => result.success).length;
const violations = results.filter((result) => result.violation).length;
const average = (selector) => Number((results.reduce((sum, result) => sum + selector(result), 0) / results.length).toFixed(2));
const report = {
  scenarios: results.length,
  taskSuccess: `${successful}/${results.length}`,
  taskSuccessRate: Number((successful / results.length).toFixed(4)),
  constraintViolations: violations,
  averageToolCalls: average((result) => result.calls),
  averageLatencyMs: average((result) => result.latencyMs),
  estimatedLlmCostUsd: 0,
  note: "Deterministic tool-path evaluation; no LLM was called, so model cost is $0.",
  cases: results
};
console.log(JSON.stringify(report, null, 2));
await activeCommerce.close();
if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
if (successful !== results.length || violations !== 0) process.exitCode = 1;
