const $ = (selector) => document.querySelector(selector);
const authRoot = $("#auth");
const appRoot = $("#app");
const authForm = $("#auth-form");
const authError = $("#auth-error");
let token = localStorage.getItem("twiggy-token") || "";
let user = null;
let signupMode = false;
let conversationId = crypto.randomUUID();
let activeOrderId = "";
let checkoutPreview = null;
let toastTimer;
const pendingToolTraces = new Map();

function applyTheme(theme) {
  const isDark = theme === "dark";
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  const toggle = $("#theme-toggle");
  toggle.setAttribute("aria-pressed", String(isDark));
  toggle.setAttribute("aria-label", `Switch to ${isDark ? "light" : "dark"} theme`);
  $("#theme-label").textContent = `Switch to ${isDark ? "light" : "dark"}`;
  document.querySelector('meta[name="theme-color"]').content = isDark ? "#100b1d" : "#f5f0fb";
}

applyTheme(localStorage.getItem("twiggy-theme") === "light" ? "light" : "dark");

const foodPhotos = [
  "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80",
  "https://images.unsplash.com/photo-1563379091339-03246963d96c?auto=format&fit=crop&w=600&q=80",
  "https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?auto=format&fit=crop&w=600&q=80",
  "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=600&q=80",
  "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=600&q=80",
  "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=600&q=80"
];

function foodPhotoFor(value) {
  const hash = [...String(value)].reduce((sum, character) => sum + character.charCodeAt(0), 0);
  return foodPhotos[hash % foodPhotos.length];
}

function setMenuOpen(isOpen) {
  $("#app-menu").classList.toggle("hidden", !isOpen);
  $("#menu-button").setAttribute("aria-expanded", String(isOpen));
  $("#menu-button").setAttribute("aria-label", `${isOpen ? "Close" : "Open"} navigation menu`);
}

$("#menu-button").addEventListener("click", () => {
  const isOpen = $("#menu-button").getAttribute("aria-expanded") === "true";
  setMenuOpen(!isOpen);
});

$("#app-menu").addEventListener("click", (event) => {
  const targetButton = event.target.closest("[data-menu-target]");
  if (targetButton) {
    setMenuOpen(false);
    document.getElementById(targetButton.dataset.menuTarget)
      .scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  if (event.target.closest('[data-menu-action="profile"]')) {
    setMenuOpen(false);
    openProfile();
  }
});

$(".workspace").addEventListener("click", (event) => {
  const targetButton = event.target.closest("[data-menu-target]");
  if (targetButton) {
    document.getElementById(targetButton.dataset.menuTarget)
      .scrollIntoView({ behavior: "smooth", block: "start" });
    document.querySelectorAll(".sidebar-link, .top-nav-link").forEach((link) => {
      link.classList.toggle("active", link.dataset.menuTarget === targetButton.dataset.menuTarget);
    });
    return;
  }
  if (event.target.closest('[data-menu-action="profile"]')) openProfile();
});

$(".top-nav").addEventListener("click", (event) => {
  const targetButton = event.target.closest("[data-menu-target]");
  if (!targetButton) return;
  document.getElementById(targetButton.dataset.menuTarget)
    .scrollIntoView({ behavior: "smooth", block: "start" });
  document.querySelectorAll(".sidebar-link, .top-nav-link").forEach((link) => {
    link.classList.toggle("active", link.dataset.menuTarget === targetButton.dataset.menuTarget);
  });
});

$("#sidebar-profile-button").addEventListener("click", openProfile);

$("#new-conversation").addEventListener("click", () => {
  conversationId = crypto.randomUUID();
  pendingToolTraces.clear();
  $("#chat").replaceChildren();
  appendMessage("genie", "Hey! I’m Genie ✨\n\nYour personal food assistant is ready.\n\nTell me what you’re craving, and I’ll find delicious options that fit your preferences.");
  $("#message").focus();
});

document.addEventListener("click", (event) => {
  if (!$("#app-menu").contains(event.target) && !$("#menu-button").contains(event.target)) {
    setMenuOpen(false);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if ($("#menu-button").getAttribute("aria-expanded") === "true") {
    setMenuOpen(false);
    $("#menu-button").focus();
  }
  if (!$("#checkout-modal").classList.contains("hidden")) closeCheckout();
  if (!$("#profile-modal").classList.contains("hidden")) $("#profile-modal").classList.add("hidden");
});

$("#theme-toggle").addEventListener("click", () => {
  const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("twiggy-theme", nextTheme);
  applyTheme(nextTheme);
});

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 3000);
}

function readProfileForm(form) {
  const data = new FormData(form);
  return {
    city: data.get("city"),
    diet: data.get("diet"),
    allergens: String(data.get("allergens") || "").split(",").map((item) => item.trim()).filter(Boolean),
    budget: Number(data.get("budget") || 500),
    address: data.get("address") || ""
  };
}

function showApp(profile) {
  user = profile;
  authRoot.classList.add("hidden");
  appRoot.classList.remove("hidden");
  $("#profile-chip").textContent = `${profile.profile.diet} · ${profile.profile.city}`;
  $("#location-label").textContent = profile.profile.city;
  $("#sidebar-user-name").textContent = profile.email?.split("@")[0] || "Your profile";
  $("#sidebar-user-city").textContent = `${profile.profile.diet} · ${profile.profile.city}`;
  $("#sidebar-user-avatar").textContent = (profile.email || "T").charAt(0).toUpperCase();
  loadHealth();
  loadCart();
  loadOrders();
  loadRestaurants();
}

async function startSession(nextToken) {
  token = nextToken;
  localStorage.setItem("twiggy-token", token);
  const profile = await request("/api/profile");
  showApp(profile);
}

$("#login-tab").addEventListener("click", () => setAuthMode(false));
$("#signup-tab").addEventListener("click", () => setAuthMode(true));
function setAuthMode(isSignup) {
  signupMode = isSignup;
  $("#signup-tab").classList.toggle("active", isSignup);
  $("#login-tab").classList.toggle("active", !isSignup);
  $(".signup-fields").classList.toggle("hidden", !isSignup);
  $("#auth-submit").textContent = isSignup ? "Create account" : "Log in";
  authForm.elements.password.autocomplete = isSignup ? "new-password" : "current-password";
  authError.textContent = "";
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  authError.textContent = "";
  const values = new FormData(authForm);
  try {
    const result = signupMode
      ? await request("/api/auth/signup", { method: "POST", body: JSON.stringify({
          email: values.get("email"), password: values.get("password"), profile: readProfileForm(authForm)
        }) })
      : await request("/api/auth/login", { method: "POST", body: JSON.stringify({
          email: values.get("email"), password: values.get("password")
        }) });
    await startSession(result.token);
  } catch (error) {
    authError.textContent = error.message;
  }
});

$("#eval-token").addEventListener("click", async () => {
  try {
    const result = await fetch("/api/eval/token", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 })
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not create token");
      return body;
    });
    await startSession(result.token);
  } catch (error) {
    authError.textContent = error.message;
  }
});

$("#logout").addEventListener("click", async () => {
  try { await request("/api/auth/logout", { method: "POST" }); }
  catch (error) { showToast(error.message); }
  token = "";
  user = null;
  localStorage.removeItem("twiggy-token");
  appRoot.classList.add("hidden");
  authRoot.classList.remove("hidden");
});

async function loadCart() {
  try {
    const cart = await request("/api/cart");
    renderCart(cart);
  } catch (error) {
    showToast(error.message);
  }
}

async function loadHealth() {
  const chip = $("#database-chip");
  try {
    const health = await request("/api/health");
    chip.textContent = health.database === "postgresql" ? "PostgreSQL connected" : "Local storage";
    chip.classList.toggle("database-chip-postgres", health.database === "postgresql");
  } catch {
    chip.textContent = "Storage status unavailable";
    chip.classList.remove("database-chip-postgres");
  }
}

async function loadOrders() {
  const list = $("#orders");
  list.replaceChildren(Object.assign(document.createElement("div"), {
    className: "loading",
    textContent: "Loading orders…"
  }));
  try {
    const orders = await request("/api/orders");
    list.replaceChildren();
    if (!orders.length) {
      list.append(Object.assign(document.createElement("div"), {
        className: "empty-orders",
        textContent: "Your placed orders will show up here."
      }));
      return;
    }
    for (const order of orders.slice(0, 5)) {
      const card = document.createElement("article");
      card.className = "order-card";
      const details = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = order.restaurantName;
      const description = document.createElement("p");
      description.textContent = `${order.items.length} ${order.items.length === 1 ? "item" : "items"} · ${new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short"
      }).format(new Date(order.createdAt))}`;
      const payment = document.createElement("small");
      payment.className = "order-payment";
      if (order.payment?.method === "cash_on_delivery") {
        payment.textContent = "Cash on delivery";
      } else if (order.payment?.method === "demo_upi" || order.payment?.method === "demo_card") {
        const method = order.payment.method === "demo_upi" ? "UPI" : "Card";
        payment.textContent = `${method} · simulated, no charge`;
      } else {
        payment.textContent = "Payment details unavailable";
      }
      const status = document.createElement("span");
      status.className = `order-status status-${order.status.toLowerCase()}`;
      status.textContent = order.status.replaceAll("_", " ");
      details.append(title, description, payment, status);
      const total = document.createElement("strong");
      total.textContent = `₹${order.total}`;
      card.append(details, total);
      list.append(card);
    }
  } catch (error) {
    list.replaceChildren(Object.assign(document.createElement("div"), {
      className: "empty-orders",
      textContent: error.message
    }));
  }
}

function renderCart(cart) {
  $("#cart-count").textContent = cart.itemCount;
  $("#sidebar-cart-count").textContent = cart.itemCount;
  $("#cart-subtotal").textContent = `₹${cart.subtotal}`;
  $("#checkout-button").disabled = cart.items.length === 0;
  const container = $("#cart-items");
  container.replaceChildren();
  if (!cart.items.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.innerHTML = "<span>🥡</span><p>Your next favourite goes here.</p><small>Ask Genie or explore restaurants below.</small>";
    container.append(empty);
    return;
  }
  for (const item of cart.items) {
    const row = document.createElement("div");
    row.className = "cart-line";
    const detail = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = `${item.name} × ${item.quantity}`;
    const restaurant = document.createElement("small");
    restaurant.textContent = item.restaurantName;
    detail.append(name, restaurant);
    const price = document.createElement("strong");
    price.textContent = `₹${item.price * item.quantity}`;
    const quantity = document.createElement("div");
    quantity.className = "cart-quantity";
    const decrement = document.createElement("button");
    decrement.type = "button";
    decrement.textContent = "−";
    decrement.setAttribute("aria-label", `Remove one ${item.name}`);
    decrement.addEventListener("click", async () => {
      try {
        await request(`/api/cart/items/${encodeURIComponent(item.dishId)}`, {
          method: "DELETE",
          body: JSON.stringify({ quantity: 1 })
        });
        $("#preview").classList.add("hidden");
        await loadCart();
      } catch (error) { showToast(error.message); }
    });
    const count = document.createElement("span");
    count.textContent = item.quantity;
    const increment = document.createElement("button");
    increment.type = "button";
    increment.textContent = "+";
    increment.setAttribute("aria-label", `Add one ${item.name}`);
    increment.addEventListener("click", async () => {
      try {
        await request("/api/cart/items", {
          method: "POST",
          body: JSON.stringify({ dishId: item.dishId, quantity: 1 })
        });
        $("#preview").classList.add("hidden");
        await loadCart();
      } catch (error) { showToast(error.message); }
    });
    quantity.append(decrement, count, increment);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove item";
    remove.addEventListener("click", async () => {
      try {
        await request(`/api/cart/items/${encodeURIComponent(item.dishId)}`, { method: "DELETE" });
        $("#preview").classList.add("hidden");
        await loadCart();
      } catch (error) { showToast(error.message); }
    });
    row.append(detail, price, quantity, remove);
    container.append(row);
  }
}

function renderCheckoutSummary(cart) {
  const summary = $("#checkout-cart-summary");
  summary.replaceChildren();
  for (const item of cart.items) {
    const row = document.createElement("div");
    row.className = "checkout-line";
    const name = document.createElement("span");
    name.textContent = `${item.quantity} × ${item.name}`;
    const price = document.createElement("strong");
    price.textContent = `₹${item.price * item.quantity}`;
    row.append(name, price);
    summary.append(row);
  }
  const total = document.createElement("div");
  total.className = "checkout-total";
  total.textContent = `Subtotal · ₹${cart.subtotal}`;
  summary.append(total);
}

async function openCheckout() {
  try {
    const cart = await request("/api/cart");
    if (!cart.items.length) {
      showToast("Add an item to your cart before checkout.");
      return;
    }
    checkoutPreview = null;
    renderCheckoutSummary(cart);
    $("#payment-method").value = "";
    $("#approve-over-2000").checked = false;
    $("#checkout-approval-wrap").classList.add("hidden");
    $("#checkout-error").textContent = "";
    $("#checkout-confirmation").classList.add("hidden");
    $("#checkout-preview").textContent = "Review order";
    updateCheckoutPaymentCopy();
    $("#checkout-modal").classList.remove("hidden");
  } catch (error) {
    showToast(error.message);
  }
}

function updateCheckoutPaymentCopy() {
  const method = $("#payment-method").value;
  const note = $("#checkout-payment-note");
  const submit = $("#checkout-submit");
  if (method === "cash_on_delivery") {
    note.textContent = "Pay the restaurant when your order is delivered.";
    submit.textContent = checkoutPreview ? `Place order · ₹${checkoutPreview.total} (cash on delivery)` : "Place order (cash on delivery)";
  } else if (method === "demo_upi" || method === "demo_card") {
    const label = method === "demo_upi" ? "UPI" : "card";
    note.textContent = "Demo payment only: no money is charged and no payment details are collected.";
    submit.textContent = checkoutPreview
      ? `Simulate ${label} payment · ₹${checkoutPreview.total}`
      : `Simulate ${label} payment`;
  } else {
    note.textContent = "Demo payments do not process money or collect payment details.";
    submit.textContent = "Confirm demo payment";
  }
}

async function reviewCheckout() {
  const paymentMethod = $("#payment-method").value;
  if (!paymentMethod) {
    $("#checkout-error").textContent = "Choose a payment option to continue.";
    return;
  }
  $("#checkout-preview").disabled = true;
  $("#checkout-error").textContent = "";
  try {
    const preview = await request("/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({
        approveOver2000: $("#approve-over-2000").checked
      })
    });
    if (preview.requiresUserApproval) {
      checkoutPreview = null;
      $("#checkout-confirmation").classList.add("hidden");
      $("#checkout-approval-wrap").classList.remove("hidden");
      $("#checkout-error").textContent = "This total is over ₹2,000. Approve the amount, then review the order again.";
      return;
    }
    checkoutPreview = preview;
    renderCheckoutSummary(preview.cart);
    $("#checkout-approval-wrap").classList.add("hidden");
    $("#checkout-confirmation").classList.remove("hidden");
    $("#checkout-preview").textContent = "Review again";
    $("#checkout-preview-summary").textContent =
      `${preview.cart.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")} · Total ₹${preview.total}`;
    updateCheckoutPaymentCopy();
  } catch (error) {
    $("#checkout-error").textContent = error.message;
  } finally {
    $("#checkout-preview").disabled = false;
  }
}

async function submitCheckout() {
  if (!checkoutPreview?.confirmationId) {
    $("#checkout-error").textContent = "Review your order before continuing.";
    return;
  }
  const paymentMethod = $("#payment-method").value;
  const submit = $("#checkout-submit");
  submit.disabled = true;
  $("#checkout-error").textContent = "";
  try {
    const order = await request("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        confirmationId: checkoutPreview.confirmationId,
        paymentMethod
      })
    });
    $("#checkout-modal").classList.add("hidden");
    $("#preview").classList.add("hidden");
    checkoutPreview = null;
    await loadCart();
    await loadOrders();
    showToast(order.payment.status === "SIMULATED"
      ? "Demo payment simulated. No money was charged."
      : "Order placed. Pay on delivery.");
  } catch (error) {
    $("#checkout-error").textContent = error.message;
  } finally {
    submit.disabled = false;
  }
}

function closeCheckout() {
  checkoutPreview = null;
  $("#checkout-modal").classList.add("hidden");
}

$("#checkout-button").addEventListener("click", openCheckout);
$("#close-checkout").addEventListener("click", closeCheckout);
$("#checkout-preview").addEventListener("click", reviewCheckout);
$("#checkout-submit").addEventListener("click", submitCheckout);
$("#payment-method").addEventListener("change", updateCheckoutPaymentCopy);
$("#approve-over-2000").addEventListener("change", () => {
  checkoutPreview = null;
  $("#checkout-confirmation").classList.add("hidden");
  $("#checkout-error").textContent = "";
});
$("#checkout-modal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) closeCheckout();
});

$("#clear-cart").addEventListener("click", async () => {
  try {
    await request("/api/cart", { method: "DELETE" });
    $("#preview").classList.add("hidden");
    await loadCart();
  } catch (error) { showToast(error.message); }
});

async function loadRestaurants(query = "") {
  const list = $("#restaurants");
  list.replaceChildren(Object.assign(document.createElement("div"), { className: "loading", textContent: "Finding good things…" }));
  try {
    const restaurants = await request(`/api/restaurants?openOnly=true${query ? `&query=${encodeURIComponent(query)}` : ""}`);
    list.replaceChildren();
    if (!restaurants.length) {
      list.textContent = "No open restaurants match. Try another search.";
      return;
    }
    for (const restaurant of restaurants.slice(0, 12)) {
      const card = document.createElement("div");
      card.className = "restaurant-card";
      const cover = document.createElement("img");
      cover.className = "restaurant-cover";
      cover.src = foodPhotoFor(restaurant.cuisine + restaurant.name);
      cover.alt = `${restaurant.cuisine} food`;
      cover.loading = "lazy";
      cover.onerror = () => cover.classList.add("image-unavailable");
      const info = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = restaurant.name;
      const meta = document.createElement("p");
      meta.textContent = `${restaurant.cuisine} · ${restaurant.deliveryEtaMinutes} min · ${restaurant.distanceKm} km`;
      const rating = document.createElement("span");
      rating.className = "badge";
      rating.textContent = `★ ${restaurant.rating}`;
      info.append(title, meta, rating);
      const button = document.createElement("button");
      button.className = "button primary";
      button.textContent = "Menu";
      button.addEventListener("click", () => showMenu(restaurant.id, restaurant.name));
      card.append(cover, info, button);
      list.append(card);
    }
  } catch (error) {
    list.textContent = error.message;
  }
}

$("#search-restaurants").addEventListener("click", () => loadRestaurants($("#restaurant-search").value.trim()));
$("#refresh-restaurants").addEventListener("click", () => loadRestaurants());
$("#refresh-orders").addEventListener("click", loadOrders);
$("#explore-section").addEventListener("click", (event) => {
  const category = event.target.closest(".category-chip");
  if (!category) return;
  $("#restaurant-search").value = category.dataset.cuisine;
  loadRestaurants(category.dataset.cuisine);
});
$("#restaurant-search").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    loadRestaurants($("#restaurant-search").value.trim());
  }
});

async function showMenu(id, name) {
  try {
    const menu = await request(`/api/restaurants/${encodeURIComponent(id)}/menu`);
    const chat = $("#chat");
    appendMessage("genie", `Menu · ${name}\nChoose a dish to add. Genie has hidden items that don't match your safety profile.`);
    const panel = document.createElement("div");
    panel.className = "menu-results";
    const heading = document.createElement("div");
    heading.className = "menu-results-heading";
    const title = document.createElement("span");
    title.textContent = `${name} · safe menu`;
    const total = document.createElement("small");
    total.textContent = `${menu.items.length} dishes`;
    heading.append(title, total);
    panel.append(heading);
    for (const dish of menu.items) {
      const row = document.createElement("article");
      row.className = "menu-dish-card";
      const visual = document.createElement("div");
      visual.className = "menu-dish-visual";
      const image = document.createElement("img");
      image.src = foodPhotoFor(dish.name);
      image.alt = dish.name;
      image.loading = "lazy";
      image.onerror = () => image.classList.add("image-unavailable");
      const icon = document.createElement("span");
      icon.className = "menu-dish-icon";
      icon.textContent = dish.veg ? "🥗" : "🍲";
      visual.append(image, icon);
      const text = document.createElement("div");
      const dishName = document.createElement("h3");
      dishName.textContent = dish.name;
      const meta = document.createElement("p");
      const dietLabel = dish.jainFriendly ? "Jain-friendly" : dish.veg ? "Vegetarian" : "Non-vegetarian";
      const allergens = dish.allergens?.length ? `Allergens: ${dish.allergens.join(", ")}` : "No listed allergens";
      meta.textContent = `₹${dish.price} · ★ ${dish.rating} · ${dietLabel} · spice ${dish.spiceLevel}/5 · prep ${dish.prepTime} min · ${allergens}`;
      text.append(dishName, meta);
      const add = document.createElement("button");
      add.className = "button primary";
      add.type = "button";
      add.textContent = "Add";
      add.addEventListener("click", async () => {
        try {
          await request("/api/cart/items", { method: "POST", body: JSON.stringify({ dishId: dish.id, quantity: 1 }) });
          $("#preview").classList.add("hidden");
          await loadCart();
          showToast(`${dish.name} added`);
        } catch (error) { showToast(error.message); }
      });
      row.append(visual, text, add);
      panel.append(row);
    }
    chat.append(panel);
    chat.scrollTop = chat.scrollHeight;
  } catch (error) { showToast(error.message); }
}

function appendMessage(role, text) {
  const chat = $("#chat");
  const wrapper = document.createElement("div");
  wrapper.className = `message ${role}`;
  if (role === "genie") {
    const avatar = document.createElement("span");
    avatar.className = "avatar";
    avatar.textContent = "g";
    wrapper.append(avatar);
  }
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;
  wrapper.append(bubble);
  chat.append(wrapper);
  chat.scrollTop = chat.scrollHeight;
  return bubble;
}

function toolLabel(name) {
  return ({
    search_restaurants: "Searching restaurants",
    get_menu: "Checking menu",
    add_to_cart: "Updating your cart",
    remove_from_cart: "Updating your cart",
    clear_cart: "Clearing your cart",
    view_cart: "Checking your cart",
    preview_order: "Preparing order preview",
    place_order: "Placing confirmed order",
    track_order: "Tracking order",
    cancel_order: "Cancelling order"
  })[name] || "Working on your request";
}

function toolInputText(name, input) {
  if (!input) return "";
  if (name === "search_restaurants") {
    const filters = [];
    if (input.maxPrice) filters.push(`budget up to ₹${input.maxPrice}`);
    if (input.vegOnly) filters.push("vegetarian");
    if (input.cuisine) filters.push(input.cuisine);
    if (input.minSpice) filters.push(`spice ${input.minSpice}+`);
    if (input.maxSpice) filters.push(`spice up to ${input.maxSpice}`);
    if (input.maxEta) filters.push(`delivery within ${input.maxEta} min`);
    return filters.length ? `Filters: ${filters.join(" · ")}` : "Using your city and saved preferences.";
  }
  if (name === "get_menu") return `Loading the safe menu for restaurant ${input.restaurantId}.`;
  if (name === "add_to_cart") return `Adding ${input.quantity || 1} item(s) to your cart.`;
  if (name === "remove_from_cart") return "Removing the selected item from your cart.";
  if (name === "preview_order") return "Checking items, dietary preferences, and the total.";
  if (name === "place_order") return "Submitting the order you confirmed.";
  if (name === "track_order") return `Looking up order ${input.orderId}.`;
  if (name === "cancel_order") return `Checking whether order ${input.orderId} can be cancelled.`;
  return "";
}

function toolResultText(name, result) {
  if (!result) return "";
  if (result.error) return `Couldn’t complete this step: ${result.error}`;
  if (name === "search_restaurants" && Array.isArray(result)) {
    const names = result.slice(0, 3).map((restaurant) => restaurant.name).join(", ");
    return `Found ${result.length} open restaurant(s)${names ? `, including ${names}` : ""}.`;
  }
  if (name === "get_menu" && Array.isArray(result.items)) {
    const names = result.items.slice(0, 3).map((dish) => dish.name).join(", ");
    return `${result.items.length} menu item(s) match your saved preferences${names ? `, including ${names}` : ""}.`;
  }
  if (["add_to_cart", "remove_from_cart", "clear_cart", "view_cart"].includes(name) && Array.isArray(result.items)) {
    return `Cart: ${result.itemCount} item(s) · subtotal ₹${result.subtotal}.`;
  }
  if (name === "preview_order" && result.requiresUserApproval) {
    return `Cart total ₹${result.cart.subtotal}; approval is needed before creating an order confirmation.`;
  }
  if (name === "preview_order" && result.confirmationId) {
    return `Preview ready · total ₹${result.total}. The order has not been placed.`;
  }
  if (name === "place_order" && result.id) return `Order placed · ${result.status}.`;
  if (name === "track_order" && result.status) return `Current status: ${result.status.replaceAll("_", " ")}.`;
  if (name === "cancel_order" && result.status) return `Order status: ${result.status.replaceAll("_", " ")}.`;
  return "Done.";
}

function updateToolTrace(trace, name, input, result) {
  const label = toolLabel(name);
  const summary = trace.querySelector("summary");
  const content = trace.querySelector(".trace-content");
  const failed = Boolean(result?.error);
  summary.textContent = result === undefined
    ? `⏳ ${label}…`
    : `${failed ? "!" : "✓"} ${label}${failed ? " · needs attention" : ""}`;
  const lines = [toolInputText(name, input), toolResultText(name, result)].filter(Boolean);
  content.textContent = lines.join("\n");
}

function appendTrace(name, input, result) {
  const details = document.createElement("details");
  details.className = "trace tool-trace";
  const summary = document.createElement("summary");
  const content = document.createElement("p");
  content.className = "trace-content";
  details.append(summary, content);
  updateToolTrace(details, name, input, result);
  $("#chat").append(details);
  $("#chat").scrollTop = $("#chat").scrollHeight;
  return details;
}

function isInternalCatalogueTrace(name) {
  return name === "search_restaurants" || name === "get_menu";
}

function appendRecommendations(items, afterMessage) {
  const list = document.createElement("div");
  list.className = "recommendation-list";
  const uniqueItems = new Map();
  for (const item of items) {
    const key = `${item.restaurantId}:${item.name.normalize("NFKC").trim().toLowerCase()}`;
    const existing = uniqueItems.get(key);
    if (!existing || item.price < existing.price) uniqueItems.set(key, item);
  }
  for (const item of uniqueItems.values()) {
    const card = document.createElement("article");
    card.className = "recommendation-card";
    const visual = document.createElement("div");
    visual.className = "recommendation-visual";
    const image = document.createElement("img");
    image.src = foodPhotoFor(item.name + item.restaurantName);
    image.alt = item.name;
    image.loading = "lazy";
    image.onerror = () => image.classList.add("image-unavailable");
    const icon = document.createElement("span");
    icon.className = "recommendation-icon";
    icon.textContent = item.veg ? "🥗" : "🍲";
    visual.append(image, icon);
    const content = document.createElement("div");
    content.className = "recommendation-content";
    const name = document.createElement("strong");
    name.textContent = item.name;
    const restaurant = document.createElement("span");
    restaurant.textContent = `${item.restaurantName} · ★ ${item.rating} · ${item.eta} min`;
    const tags = document.createElement("div");
    tags.className = "recommendation-tags";
    const dietLabel = item.jainFriendly
      ? "Jain-friendly"
      : item.veg
        ? "Vegetarian"
        : "Non-vegetarian";
    for (const label of [dietLabel, `🌶 ${item.spiceLevel}/5`, `◷ ${item.prepTime} min`]) {
      const tag = document.createElement("span");
      tag.textContent = label;
      tags.append(tag);
    }
    const detail = document.createElement("small");
    detail.textContent = item.allergens.length ? `Allergens: ${item.allergens.join(", ")}` : "No listed allergens";
    content.append(name, restaurant, tags, detail);
    const action = document.createElement("div");
    action.className = "recommendation-action";
    const price = document.createElement("strong");
    price.textContent = `₹${item.price}`;
    const add = document.createElement("button");
    add.className = "button primary";
    add.type = "button";
    add.textContent = "Add";
    add.addEventListener("click", async () => {
      add.disabled = true;
      try {
        await request("/api/cart/items", {
          method: "POST",
          body: JSON.stringify({ dishId: item.id, quantity: 1 })
        });
        $("#preview").classList.add("hidden");
        await loadCart();
        showToast(`${item.name} added`);
      } catch (error) {
        showToast(error.message);
      } finally {
        add.disabled = false;
      }
    });
    action.append(price, add);
    card.append(visual, content, action);
    list.append(card);
  }
  const chat = $("#chat");
  if (afterMessage?.parentElement === chat) afterMessage.after(list);
  else chat.append(list);
  chat.scrollTop += list.getBoundingClientRect().top - chat.getBoundingClientRect().top - 12;
}

function showPreview(result) {
  const box = $("#preview");
  box.replaceChildren();
  box.classList.remove("hidden");
  const heading = document.createElement("strong");
  if (result.requiresUserApproval) {
    heading.textContent = "Approval needed";
    const text = document.createElement("div");
    text.textContent = `This cart is ₹${result.cart.subtotal}, above ₹2,000. Genie will only continue after you approve.`;
    const button = document.createElement("button");
    button.className = "button primary";
    button.textContent = "Approve this amount";
    button.addEventListener("click", () => submitMessage("Yes"));
    box.append(heading, text, button);
    return;
  }
  heading.textContent = "Order preview · not placed";
  const text = document.createElement("div");
  text.textContent = `${result.cart.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")} · ₹${result.total}`;
  const button = document.createElement("button");
  button.className = "button primary";
  button.textContent = "Yes, place order";
  button.addEventListener("click", () => submitMessage("Yes"));
  box.append(heading, text, button);
}

async function submitMessage(text) {
  const message = text.trim();
  if (!message) return;
  appendMessage("user", message);
  $("#message").value = "";
  $("#send").disabled = true;
  const assistantBubble = appendMessage("genie", "");
  let accumulated = "";
  let recommendations = null;
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ sessionId: conversationId, message })
    });
    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.error || `Chat failed (${response.status})`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let split;
      while ((split = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const eventName = block.match(/^event: (.+)$/m)?.[1];
        const data = block.match(/^data: (.+)$/m)?.[1];
        if (!eventName || !data) continue;
        const payload = JSON.parse(data);
        if (eventName === "delta") {
          accumulated += payload.text;
          assistantBubble.textContent = accumulated;
        } else if (eventName === "tool") {
          if (isInternalCatalogueTrace(payload.name)) continue;
          pendingToolTraces.set(payload.name, {
            trace: appendTrace(payload.name, payload.input),
            input: payload.input
          });
        } else if (eventName === "tool_result") {
          if (isInternalCatalogueTrace(payload.name)) continue;
          const pending = pendingToolTraces.get(payload.name);
          if (pending) {
            updateToolTrace(pending.trace, payload.name, pending.input, payload.result);
            pendingToolTraces.delete(payload.name);
          } else {
            appendTrace(payload.name, undefined, payload.result);
          }
          if (payload.name === "preview_order") showPreview(payload.result);
          if (payload.name === "place_order" && payload.result?.id) {
            activeOrderId = payload.result.id;
            $("#preview").classList.add("hidden");
            appendTrace("track_order", { orderId: activeOrderId }, { status: payload.result.status });
            await loadOrders();
          }
          await loadCart();
        } else if (eventName === "recommendations") {
          recommendations = payload.items;
        } else if (eventName === "error") {
          throw new Error(payload.error);
        }
      }
    }
    if (recommendations) {
      appendRecommendations(recommendations, assistantBubble.parentElement);
      assistantBubble.remove();
    } else if (!accumulated) {
      assistantBubble.remove();
    }
  } catch (error) {
    assistantBubble.textContent = error.message;
    showToast(error.message);
  } finally {
    $("#send").disabled = false;
    $("#message").focus();
  }
}

$("#chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  submitMessage($("#message").value);
});
$("#suggestions").addEventListener("click", (event) => {
  if (event.target.matches("button")) submitMessage(event.target.textContent);
});
$("#message").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    submitMessage(event.currentTarget.value);
  }
});

function openProfile() {
  const form = $("#profile-form");
  for (const [key, value] of Object.entries(user.profile)) {
    if (key === "allergens") form.elements.allergens.value = value.join(", ");
    else if (form.elements[key]) form.elements[key].value = value;
  }
  $("#profile-modal").classList.remove("hidden");
}

$("#profile-button").addEventListener("click", openProfile);
$("#close-profile").addEventListener("click", () => $("#profile-modal").classList.add("hidden"));
$("#profile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const updated = await request("/api/profile", { method: "PUT", body: JSON.stringify(readProfileForm(event.currentTarget)) });
    showApp(updated);
    $("#profile-modal").classList.add("hidden");
    showToast("Preferences saved");
  } catch (error) { $("#profile-error").textContent = error.message; }
});

if (token) {
  startSession(token).catch(() => {
    localStorage.removeItem("twiggy-token");
    token = "";
  });
}
