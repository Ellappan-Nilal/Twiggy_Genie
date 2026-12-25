import crypto from "node:crypto";
import { loadCatalogue } from "./catalogue.js";
import { createPersistence } from "./persistence.js";

const diets = new Set(["veg", "nonveg", "jain", "eggetarian"]);
const paymentMethods = new Set(["demo_upi", "demo_card", "cash_on_delivery"]);
const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const confirmationTtlMs = 5 * 60 * 1000;
const allergenAliases = new Map([
  ["peanuts", "peanut"],
  ["groundnut", "peanut"],
  ["groundnuts", "peanut"],
  ["ground_nut", "peanut"],
  ["ground_nuts", "peanut"],
  ["tree_nuts", "tree_nut"],
  ["almond", "tree_nut"],
  ["almonds", "tree_nut"],
  ["cashew", "tree_nut"],
  ["cashews", "tree_nut"],
  ["walnut", "tree_nut"],
  ["walnuts", "tree_nut"],
  ["pecan", "tree_nut"],
  ["pecans", "tree_nut"],
  ["pistachio", "tree_nut"],
  ["pistachios", "tree_nut"],
  ["hazelnut", "tree_nut"],
  ["hazelnuts", "tree_nut"],
  ["milk", "dairy"],
  ["lactose", "dairy"],
  ["eggs", "egg"],
  ["soya", "soy"],
  ["wheat", "gluten"],
  ["shell_fish", "shellfish"],
  ["shrimp", "shellfish"],
  ["shrimps", "shellfish"],
  ["prawn", "shellfish"],
  ["prawns", "shellfish"],
  ["crustacean", "shellfish"],
  ["crustaceans", "shellfish"]
]);

export function normalizeAllergen(value) {
  const normalized = String(value).trim().toLowerCase().replace(/[\s-]+/g, "_");
  return allergenAliases.get(normalized) || normalized;
}

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function passwordHash(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function cartTotal(cart) {
  return cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

export class Commerce {
  constructor() {
    this.restaurants = loadCatalogue();
    this.persistence = createPersistence();
    this.saveQueue = Promise.resolve();
    this.state = {
      users: [],
      carts: {},
      orders: [],
      confirmations: []
    };
  }

  static async create() {
    const commerce = new Commerce();
    const persisted = await commerce.persistence.load();
    if (persisted) {
      commerce.state = {
        users: persisted.users || [],
        carts: persisted.carts || {},
        orders: persisted.orders || [],
        confirmations: persisted.confirmations || []
      };
    }
    return commerce;
  }

  save() {
    const snapshot = JSON.parse(JSON.stringify(this.state));
    const operation = this.saveQueue.then(
      () => this.persistence.save(snapshot),
      () => this.persistence.save(snapshot)
    );
    this.saveQueue = operation.catch(() => {});
    return operation;
  }

  async close() {
    await this.saveQueue;
    await this.persistence.close();
  }

  async createUser(profile, credentials = {}) {
    const normalized = this.validateProfile(profile);
    if (credentials.email) {
      const email = String(credentials.email).trim().toLowerCase();
      if (this.state.users.some((user) => user.email === email)) {
        throw new Error("An account with this email already exists");
      }
      const salt = crypto.randomBytes(16).toString("hex");
      const user = {
        id: crypto.randomUUID(),
        email,
        salt,
        passwordHash: passwordHash(String(credentials.password), salt),
        profile: normalized
      };
      return this.finishUserCreation(user);
    }

    const user = { id: crypto.randomUUID(), email: null, profile: normalized };
    return this.finishUserCreation(user);
  }

  async finishUserCreation(user) {
    const token = crypto.randomBytes(32).toString("base64url");
    user.tokenHash = hash(token);
    this.state.users.push(user);
    this.state.carts[user.id] = { userId: user.id, items: [], updatedAt: new Date().toISOString() };
    await this.save();
    return { token, user: this.publicUser(user) };
  }

  validateProfile(profile = {}) {
    const diet = String(profile.diet || "veg").toLowerCase();
    if (!diets.has(diet)) throw new Error("diet must be veg, nonveg, jain, or eggetarian");
    const city = String(profile.city || "Bengaluru").trim();
    if (!city) throw new Error("city is required");
    const allergens = profile.allergens || [];
    if (!Array.isArray(allergens)) throw new Error("allergens must be an array");
    const budget = Number(profile.budget ?? 500);
    if (!Number.isFinite(budget) || budget <= 0) throw new Error("budget must be a positive number");
    return {
      diet,
      allergens: allergens.map(normalizeAllergen).filter(Boolean),
      city,
      budget,
      address: String(profile.address || "")
    };
  }

  publicUser(user) {
    return { id: user.id, email: user.email, profile: user.profile };
  }

  authenticate(token) {
    if (!token) return null;
    const digest = hash(token);
    const user = this.state.users.find((candidate) => safeEqual(candidate.tokenHash, digest));
    return user ? this.publicUser(user) : null;
  }

  async login(email, password) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const user = this.state.users.find((candidate) => candidate.email === normalizedEmail);
    if (!user || !user.salt || !safeEqual(user.passwordHash, passwordHash(String(password || ""), user.salt))) {
      throw new Error("Invalid email or password");
    }
    return this.finishTokenRotation(user);
  }

  async logout(userId) {
    const user = this.requireUser(userId);
    user.tokenHash = hash(crypto.randomBytes(32).toString("base64url"));
    await this.save();
  }

  async finishTokenRotation(user) {
    const token = crypto.randomBytes(32).toString("base64url");
    user.tokenHash = hash(token);
    await this.save();
    return { token, user: this.publicUser(user) };
  }

  async updateProfile(userId, profile) {
    const user = this.requireUser(userId);
    user.profile = this.validateProfile({ ...user.profile, ...profile });
    await this.save();
    return this.publicUser(user);
  }

  requireUser(userId) {
    const user = this.state.users.find((candidate) => candidate.id === userId);
    if (!user) throw new Error("User not found");
    return user;
  }

  isAllowed(user, dish) {
    const allergens = new Set(user.profile.allergens.map(normalizeAllergen));
    if (dish.allergens.some((allergen) => allergens.has(normalizeAllergen(allergen)))) return false;
    if (user.profile.diet === "veg" && !dish.veg) return false;
    if (user.profile.diet === "jain" && (!dish.veg || !dish.jainFriendly)) return false;
    const isEggDish = dish.vegType ? dish.vegType === "egg" : /\begg\b/i.test(dish.name);
    if (user.profile.diet === "eggetarian" && !dish.veg && !isEggDish) return false;
    return true;
  }

  searchRestaurants(userId, filters = {}) {
    const user = this.requireUser(userId);
    const city = String(filters.city || user.profile.city).toLowerCase();
    const query = String(filters.query || "").toLowerCase();
    return this.restaurants.flatMap((restaurant) => {
      if (restaurant.city.toLowerCase() !== city) return [];
      if (filters.cuisine && !restaurant.cuisine.toLowerCase().includes(String(filters.cuisine).toLowerCase())) return [];
      if (filters.minRating && restaurant.rating < Number(filters.minRating)) return [];
      if (filters.openOnly !== false && !restaurant.isOpen) return [];
      const searchableText = `${restaurant.name} ${restaurant.cuisine} ${restaurant.dishes.map((dish) => dish.name).join(" ")}`;
      if (query && !searchableText.toLowerCase().includes(query)) return [];
      const budget = Number(filters.maxPrice ?? filters.budget ?? user.profile.budget);
      const matchingDishes = restaurant.dishes.filter((dish) => {
        if (!this.isAllowed(user, dish) || dish.price > budget) return false;
        if (filters.vegOnly && !dish.veg) return false;
        if (filters.minSpice && dish.spiceLevel < Number(filters.minSpice)) return false;
        if (filters.maxSpice && dish.spiceLevel > Number(filters.maxSpice)) return false;
        const eta = Math.ceil(restaurant.distanceKm * 4 + dish.prepTime);
        if (filters.maxEta && eta > Number(filters.maxEta)) return false;
        return true;
      });
      if (!matchingDishes.length) return [];
      return [{
        restaurant,
        matchingDishes,
        deliveryEtaMinutes: Math.min(...matchingDishes.map((dish) =>
          Math.ceil(restaurant.distanceKm * 4 + dish.prepTime)))
      }];
    }).map(({ restaurant, matchingDishes, deliveryEtaMinutes }) => ({
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      isOpen: restaurant.isOpen,
      deliveryEtaMinutes,
      distanceKm: restaurant.distanceKm,
      matchingDishCount: matchingDishes.length
    })).sort((a, b) => b.rating - a.rating);
  }

  getMenu(userId, restaurantId) {
    const user = this.requireUser(userId);
    const restaurant = this.requireRestaurant(restaurantId);
    return {
      restaurant: this.restaurantSummary(restaurant),
      items: restaurant.dishes.filter((dish) => this.isAllowed(user, dish)).map((dish) => ({
        id: dish.id,
        name: dish.name,
        price: dish.price,
        veg: dish.veg,
        jainFriendly: dish.jainFriendly,
        spiceLevel: dish.spiceLevel,
        allergens: dish.allergens,
        prepTime: dish.prepTime,
        rating: dish.rating
      }))
    };
  }

  restaurantSummary(restaurant) {
    return {
      id: restaurant.id, name: restaurant.name, city: restaurant.city,
      cuisine: restaurant.cuisine, rating: restaurant.rating,
      isOpen: restaurant.isOpen, distanceKm: restaurant.distanceKm
    };
  }

  requireRestaurant(restaurantId) {
    const restaurant = this.restaurants.find((candidate) => candidate.id === String(restaurantId));
    if (!restaurant) throw new Error("Restaurant not found");
    return restaurant;
  }

  findDish(dishId) {
    for (const restaurant of this.restaurants) {
      const dish = restaurant.dishes.find((candidate) => candidate.id === String(dishId));
      if (dish) return { restaurant, dish };
    }
    throw new Error("Dish not found");
  }

  getCart(userId) {
    this.requireUser(userId);
    const cart = this.state.carts[userId] || { userId, items: [], updatedAt: new Date().toISOString() };
    return {
      ...cart,
      items: cart.items.map((item) => ({ ...item })),
      subtotal: cartTotal(cart),
      itemCount: cart.items.reduce((sum, item) => sum + item.quantity, 0)
    };
  }

  async addToCart(userId, dishId, quantity = 1) {
    const user = this.requireUser(userId);
    const { restaurant, dish } = this.findDish(dishId);
    if (!restaurant.isOpen) throw new Error("This restaurant is closed and cannot accept orders");
    if (!this.isAllowed(user, dish)) throw new Error("This dish violates your diet or allergen profile");
    const amount = Number(quantity);
    if (!Number.isInteger(amount) || amount < 1 || amount > 20) throw new Error("quantity must be an integer from 1 to 20");
    const cart = this.state.carts[userId];
    if (cart.items.some((item) => item.restaurantId !== restaurant.id)) {
      throw new Error("A cart can contain dishes from one restaurant only; clear it before switching restaurants");
    }
    const line = cart.items.find((item) => item.dishId === dish.id);
    if (line) line.quantity = Math.min(20, line.quantity + amount);
    else cart.items.push({
      dishId: dish.id, restaurantId: restaurant.id, restaurantName: restaurant.name,
      name: dish.name, price: dish.price, veg: dish.veg, jainFriendly: dish.jainFriendly,
      allergens: dish.allergens, quantity: amount
    });
    cart.updatedAt = new Date().toISOString();
    this.invalidateConfirmations(userId);
    await this.save();
    return this.getCart(userId);
  }

  async removeFromCart(userId, dishId, quantity) {
    this.requireUser(userId);
    const cart = this.state.carts[userId];
    const line = cart.items.find((item) => item.dishId === String(dishId));
    if (!line) throw new Error("Dish is not in the cart");
    if (quantity === undefined || Number(quantity) >= line.quantity) {
      cart.items = cart.items.filter((item) => item.dishId !== String(dishId));
    } else {
      const amount = Number(quantity);
      if (!Number.isInteger(amount) || amount < 1) throw new Error("quantity must be a positive integer");
      line.quantity -= amount;
    }
    cart.updatedAt = new Date().toISOString();
    this.invalidateConfirmations(userId);
    await this.save();
    return this.getCart(userId);
  }

  async clearCart(userId) {
    this.requireUser(userId);
    this.state.carts[userId].items = [];
    this.state.carts[userId].updatedAt = new Date().toISOString();
    this.invalidateConfirmations(userId);
    await this.save();
    return this.getCart(userId);
  }

  invalidateConfirmations(userId) {
    this.state.confirmations = this.state.confirmations.filter((item) => item.userId !== userId);
  }

  async previewOrder(userId, approveOver2000 = false, maxTotal) {
    const user = this.requireUser(userId);
    const cart = this.getCart(userId);
    if (cart.items.length === 0) throw new Error("Your cart is empty");
    if (maxTotal !== undefined && (!Number.isFinite(maxTotal) || maxTotal <= 0)) {
      throw new Error("maxTotal must be a positive number");
    }
    const restaurant = this.requireRestaurant(cart.items[0].restaurantId);
    if (!restaurant.isOpen) throw new Error("This restaurant is closed and cannot accept orders");
    for (const item of cart.items) {
      const { dish } = this.findDish(item.dishId);
      if (!this.isAllowed(user, dish)) throw new Error("The cart contains a dish that violates your profile");
    }
    this.invalidateConfirmations(userId);
    if (maxTotal !== undefined && cart.subtotal > maxTotal) {
      await this.save();
      return {
        exceedsBudget: true,
        message: `Cart total ₹${cart.subtotal} exceeds the stated budget of ₹${maxTotal}. No order confirmation was created.`,
        cart,
        total: cart.subtotal,
        maxTotal,
        currency: "INR"
      };
    }
    if (cart.subtotal > 2000 && !approveOver2000) {
      await this.save();
      return {
        requiresUserApproval: true,
        message: "Cart total is over ₹2,000. Ask the user to confirm this amount before creating an order confirmation.",
        cart
      };
    }
    const confirmationId = crypto.randomBytes(24).toString("base64url");
    const confirmation = {
      idHash: hash(confirmationId), userId, cartHash: hash(JSON.stringify(cart.items)),
      expiresAt: Date.now() + confirmationTtlMs,
      total: cart.subtotal
    };
    this.state.confirmations.push(confirmation);
    await this.save();
    return {
      confirmationId,
      expiresAt: new Date(confirmation.expiresAt).toISOString(),
      cart,
      total: cart.subtotal,
      currency: "INR"
    };
  }

  async placeOrder(userId, confirmationId, paymentMethod = "cash_on_delivery") {
    if (!paymentMethods.has(paymentMethod)) {
      throw new Error("paymentMethod must be demo_upi, demo_card, or cash_on_delivery");
    }
    const user = this.requireUser(userId);
    const digest = hash(String(confirmationId || ""));
    const confirmation = this.state.confirmations.find((item) =>
      item.userId === userId && safeEqual(item.idHash, digest));
    if (!confirmation || confirmation.expiresAt <= Date.now()) {
      throw new Error("A valid, unexpired confirmation id from preview_order is required");
    }
    const cart = this.getCart(userId);
    if (hash(JSON.stringify(cart.items)) !== confirmation.cartHash) {
      throw new Error("Cart changed after preview; preview the order again");
    }
    if (cart.subtotal > 2000 && cart.subtotal > confirmation.total) {
      throw new Error("Cart total changed; preview the order again");
    }
    const restaurant = this.requireRestaurant(cart.items[0].restaurantId);
    if (!restaurant.isOpen) throw new Error("This restaurant is closed and cannot accept orders");
    for (const item of cart.items) {
      const { dish } = this.findDish(item.dishId);
      if (!this.isAllowed(user, dish)) throw new Error("The cart contains a dish that violates your profile");
    }
    const now = new Date();
    const order = {
      id: `ord_${crypto.randomUUID()}`,
      userId,
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      items: cart.items.map((item) => ({ ...item })),
      total: cart.subtotal,
      payment: {
        method: paymentMethod,
        status: paymentMethod === "cash_on_delivery" ? "DUE_ON_DELIVERY" : "SIMULATED"
      },
      status: "PLACED",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      estimatedDeliveryAt: new Date(now.getTime() + 30 * 60 * 1000).toISOString(),
      statusHistory: [{ status: "PLACED", at: now.toISOString() }]
    };
    this.state.orders.push(order);
    this.state.confirmations = this.state.confirmations.filter((item) => item !== confirmation);
    this.state.carts[userId].items = [];
    this.state.carts[userId].updatedAt = now.toISOString();
    await this.save();
    return order;
  }

  async trackOrder(userId, orderId) {
    const order = this.state.orders.find((candidate) => candidate.userId === userId && candidate.id === String(orderId));
    if (!order) throw new Error("Order not found");
    const previousStatus = order.status;
    this.advanceOrder(order);
    if (previousStatus !== order.status) await this.save();
    return order;
  }

  advanceOrder(order, now = Date.now()) {
    if (["CANCELLED", "DELIVERED"].includes(order.status)) return;
    const elapsed = now - new Date(order.createdAt).getTime();
    const targetStage = Math.min(Math.floor(elapsed / 12000), stages.length - 1);
    while (stages.indexOf(order.status) < targetStage) {
      const nextStage = stages.indexOf(order.status) + 1;
      order.status = stages[nextStage];
      order.updatedAt = new Date(new Date(order.createdAt).getTime() + nextStage * 12000).toISOString();
      order.statusHistory.push({ status: order.status, at: order.updatedAt });
    }
  }

  async simulateOrders() {
    let changed = false;
    for (const order of this.state.orders) {
      const before = order.status;
      this.advanceOrder(order);
      if (before !== order.status) changed = true;
    }
    if (changed) await this.save();
  }

  getOrders(userId) {
    this.requireUser(userId);
    return this.state.orders
      .filter((order) => order.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((order) => ({ ...order, items: order.items.map((item) => ({ ...item })) }));
  }

  async cancelOrder(userId, orderId) {
    const order = this.state.orders.find((candidate) => candidate.userId === userId && candidate.id === String(orderId));
    if (!order) throw new Error("Order not found");
    const previousStatus = order.status;
    this.advanceOrder(order);
    if (previousStatus !== order.status) await this.save();
    if (!["PLACED", "ACCEPTED"].includes(order.status)) {
      throw new Error("Order can no longer be cancelled after preparation begins");
    }
    order.status = "CANCELLED";
    order.updatedAt = new Date().toISOString();
    order.statusHistory.push({ status: "CANCELLED", at: order.updatedAt });
    await this.save();
    return order;
  }
}
