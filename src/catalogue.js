import fs from "node:fs";
import path from "node:path";

const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const restaurantNames = [
  "Meghana Foods", "Asha Tiffins", "Green Leaf Kitchen", "Bombay Spice House",
  "Dosa Junction", "Curry Patta", "The Millet Bowl", "Punjabi Zaika",
  "Coastal Curry Co.", "Wok & Roll", "Tandoori Trail", "Saffron Table",
  "Namma Ooru Meals", "Little Italy Cafe", "Biryani Darbar", "Chaat Bazaar",
  "Himalayan Momos", "Annapurna Kitchen", "The Paneer Project", "Urban Thali"
];
const dishNames = [
  ["Paneer Tikka", "Kadai Paneer", "Dal Tadka", "Veg Biryani", "Masala Dosa"],
  ["Chicken 65", "Chicken Biryani", "Pepper Chicken", "Egg Curry", "Mutton Rogan Josh"],
  ["Idli Sambar", "Rava Dosa", "Chole Bhature", "Palak Paneer", "Jeera Rice"],
  ["Hakka Noodles", "Gobi Manchurian", "Chilli Chicken", "Veg Fried Rice", "Paneer Chilli"],
  ["Jain Dal Khichdi", "Jain Paneer Curry", "Plain Dosa", "Steamed Rice", "Fruit Bowl"]
];
const cuisines = ["South Indian", "North Indian", "Chinese", "Biryani", "Continental"];

function stable(index, seed) {
  const value = Math.sin((index + 1) * (seed + 11)) * 10000;
  return value - Math.floor(value);
}

function makeDish(restaurantIndex, dishIndex) {
  const group = dishNames[Math.floor(dishIndex / 5)];
  const name = group[dishIndex % 5];
  const veg = !/Chicken|Mutton|Egg/.test(name);
  const jainFriendly = /^Jain /.test(name) || ["Plain Dosa", "Steamed Rice", "Fruit Bowl"].includes(name);
  const allergens = /Paneer|Dosa|Idli|Tikka|Noodles|Bhature|Momos|Khichdi/i.test(name) ? ["dairy", "gluten"] : [];
  const spicy = 1 + Math.floor(stable(restaurantIndex * 25 + dishIndex, 4) * 5);
  return {
    id: `d${String(restaurantIndex + 1).padStart(3, "0")}-${String(dishIndex + 1).padStart(2, "0")}`,
    name,
    description: `${name}, prepared fresh to order.`,
    price: 99 + Math.floor(stable(restaurantIndex * 25 + dishIndex, 8) * 300),
    veg,
    jainFriendly,
    spiceLevel: spicy,
    allergens,
    prepTime: 12 + Math.floor(stable(dishIndex, restaurantIndex + 2) * 24),
    rating: Number((3.5 + stable(dishIndex, restaurantIndex + 9) * 1.5).toFixed(1))
  };
}

function fallbackRestaurants() {
  return Array.from({ length: 120 }, (_, index) => {
    const name = restaurantNames[index % restaurantNames.length];
    return {
      id: `r${String(index + 1).padStart(3, "0")}`,
      name: index < restaurantNames.length ? name : `${name} ${Math.floor(index / restaurantNames.length) + 1}`,
      description: "Local restaurant serving freshly prepared meals.",
      city: cities[index % cities.length],
      cuisine: cuisines[index % cuisines.length],
      rating: Number((3.6 + stable(index, 22) * 1.4).toFixed(1)),
      distanceKm: Number((1 + stable(index, 27) * 9).toFixed(1)),
      isOpen: index % 11 !== 0,
      dishes: Array.from({ length: 25 }, (_, dishIndex) => makeDish(index, dishIndex))
    };
  });
}

function normalizeRestaurant(restaurant, index) {
  const dishes = restaurant.dishes || restaurant.menu || restaurant.items || [];
  const restaurantId = String(restaurant.id || restaurant.restaurantId || restaurant.restaurant_id || `r${String(index + 1).padStart(3, "0")}`);
  const openValue = restaurant.isOpen ?? restaurant.is_open ?? restaurant.open ?? restaurant.status;
  return {
    ...restaurant,
    id: restaurantId,
    name: String(restaurant.name || restaurant.restaurantName || restaurant.restaurant_name || `Restaurant ${index + 1}`),
    description: String(restaurant.description || ""),
    city: String(restaurant.city || restaurant.location?.city || cities[index % cities.length]),
    cuisine: String(restaurant.cuisine || "Indian"),
    rating: Number(restaurant.rating || 0),
    distanceKm: Number(restaurant.distanceKm || restaurant.distance_km || 4),
    isOpen: openValue === undefined || String(openValue).trim() === "" ? true : asBoolean(openValue),
    dishes: dishes.map((dish, dishIndex) => ({
      ...dish,
      id: String(dish.id || dish.dishId || dish.dish_id || `${restaurantId}-d${dishIndex + 1}`),
      name: String(dish.name || dish.dishName || dish.dish_name || `Dish ${dishIndex + 1}`),
      price: Number(dish.price ?? dish.priceInr ?? dish.price_inr ?? 0),
      vegType: String(dish.vegType ?? dish.veg_type ?? "").toLowerCase(),
      veg: dish.vegType || dish.veg_type
        ? String(dish.vegType || dish.veg_type).toLowerCase() === "veg"
        : asBoolean(dish.veg ?? dish.vegetarian ?? dish.isVeg ?? dish.is_veg),
      jainFriendly: asBoolean(dish.jainFriendly ?? dish.jain_friendly),
      spiceLevel: Number(dish.spiceLevel ?? dish.spice_level ?? 1),
      allergens: listValue(dish.allergens),
      prepTime: Number(dish.prepTime ?? dish.prep_time ?? 20),
      rating: Number(dish.rating || restaurant.rating || 0)
    }))
  };
}

function asBoolean(value) {
  return value === true || value === 1 || ["true", "1", "yes", "veg", "vegetarian", "open", "active", "available"].includes(String(value).toLowerCase());
}

function listValue(value) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {}
  return value.split(/[;,|]/).map((item) => item.trim()).filter(Boolean);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted && char === '"' && text[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && char === ",") {
      row.push(cell);
      cell = "";
    } else if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const headers = (rows.shift() || []).map((header) => header.trim());
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}

function loadCsvDataset(filename) {
  const records = parseCsv(fs.readFileSync(filename, "utf8"));
  const directory = path.dirname(filename);
  const basename = path.basename(filename).toLowerCase();
  const restaurantFile = basename.includes("restaurant");
  const companion = restaurantFile
    ? ["dishes.csv", "menus.csv"].map((name) => path.join(directory, name)).find((candidate) => fs.existsSync(candidate))
    : null;
  const dishes = companion ? parseCsv(fs.readFileSync(companion, "utf8")) : records;
  const restaurants = new Map();
  const restaurantRows = restaurantFile ? records : [];
  for (const row of restaurantRows) {
    const id = row.id || row.restaurantId || row.restaurant_id;
    if (!id) continue;
    restaurants.set(String(id), { ...row, id: String(id), dishes: [] });
  }
  for (const row of dishes) {
    const restaurantId = String(row.restaurantId || row.restaurant_id || row.restaurantID || row.id || "");
    if (!restaurantId) continue;
    let restaurant = restaurants.get(restaurantId);
    if (!restaurant) {
      restaurant = {
        id: restaurantId,
        name: row.restaurantName || row.restaurant_name || row.name,
        description: row.restaurantDescription || row.restaurant_description || "",
        city: row.city,
        cuisine: row.cuisine,
        rating: row.restaurantRating || row.restaurant_rating || row.rating,
        distanceKm: row.distanceKm || row.distance_km,
        isOpen: row.isOpen || row.is_open,
        dishes: []
      };
      restaurants.set(restaurantId, restaurant);
    }
    const dishName = row.dishName || row.dish_name || row.name;
    if (!dishName) continue;
    restaurant.dishes.push({
      id: row.id || row.dishId || row.dish_id,
      name: dishName,
      description: row.dishDescription || row.dish_description,
      price: row.price || row.priceInr || row.price_inr,
      vegType: row.veg_type,
      veg: row.veg || row.vegetarian,
      jainFriendly: row.jainFriendly || row.jain_friendly,
      spiceLevel: row.spiceLevel || row.spice_level,
      allergens: row.allergens,
      prepTime: row.prepTime || row.prep_time,
      rating: row.dishRating || row.dish_rating
    });
  }
  return Array.from(restaurants.values()).map(normalizeRestaurant);
}

function loadExternalDataset(filename) {
  if (path.extname(filename).toLowerCase() === ".csv") {
    const restaurants = loadCsvDataset(filename);
    if (!restaurants.length) throw new Error(`Dataset at ${filename} did not contain restaurants`);
    return restaurants;
  }
  const parsed = JSON.parse(fs.readFileSync(filename, "utf8"));
  const restaurants = Array.isArray(parsed) ? parsed : parsed.restaurants;
  if (!Array.isArray(restaurants) || restaurants.length === 0) {
    throw new Error(`Dataset at ${filename} must contain a non-empty restaurants array`);
  }
  return restaurants.map(normalizeRestaurant);
}

export function loadCatalogue() {
  const configured = process.env.DATASET_PATH;
  if (configured && !fs.existsSync(configured)) {
    throw new Error(`DATASET_PATH does not exist: ${configured}`);
  }
  if (configured && fs.existsSync(configured) && fs.statSync(configured).isDirectory()) {
    const directory = path.resolve(configured);
    const csvFile = ["restaurants.csv", "dishes.csv", "menu.csv"].map((name) => path.join(directory, name)).find((file) => fs.existsSync(file));
    if (csvFile) return loadExternalDataset(csvFile);
    const jsonFile = ["restaurants.json", "dataset.json"].map((name) => path.join(directory, name)).find((file) => fs.existsSync(file));
    if (jsonFile) return loadExternalDataset(jsonFile);
    throw new Error(`No supported dataset found in ${directory}`);
  }
  const candidates = configured ? [path.resolve(configured)] : [
    path.resolve("data/restaurants.json"),
    path.resolve("data/dataset.json"),
    path.resolve("restaurants.csv"),
    path.resolve("data/restaurants.csv"),
    path.resolve("restaurants.json"),
    path.resolve("data/dishes.csv")
  ];
  const dataset = candidates.find((candidate) => fs.existsSync(candidate));
  return dataset ? loadExternalDataset(dataset) : fallbackRestaurants();
}

export const catalogueInfo = {
  fallback: !process.env.DATASET_PATH && !fs.existsSync(path.resolve("data/restaurants.json")) &&
    !fs.existsSync(path.resolve("data/dataset.json")) &&
    !fs.existsSync(path.resolve("restaurants.csv")) &&
    !fs.existsSync(path.resolve("data/restaurants.csv")) &&
    !fs.existsSync(path.resolve("restaurants.json")) &&
    !fs.existsSync(path.resolve("data/dishes.csv")),
  fallbackRestaurants: 120,
  fallbackDishesPerRestaurant: 25
};
