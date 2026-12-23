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
let toastTimer;

function applyTheme(theme) {
  const isDark = theme === "dark";
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  const toggle = $("#theme-toggle");
  toggle.setAttribute("aria-pressed", String(isDark));
  toggle.setAttribute("aria-label", `Switch to ${isDark ? "light" : "dark"} theme`);
  $("#theme-label").textContent = `Switch to ${isDark ? "light" : "dark"}`;
  document.querySelector('meta[name="theme-color"]').content = isDark ? "#171c19" : "#fff9f0";
}

applyTheme(localStorage.getItem("twiggy-theme") === "dark" ? "dark" : "light");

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

document.addEventListener("click", (event) => {
  if (!$("#app-menu").contains(event.target) && !$("#menu-button").contains(event.target)) {
    setMenuOpen(false);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && $("#menu-button").getAttribute("aria-expanded") === "true") {
    setMenuOpen(false);
    $("#menu-button").focus();
  }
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
      const status = document.createElement("span");
      status.className = `order-status status-${order.status.toLowerCase()}`;
      status.textContent = order.status.replaceAll("_", " ");
      details.append(title, description, status);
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
  $("#cart-subtotal").textContent = `₹${cart.subtotal}`;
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
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", async () => {
      try {
        await request(`/api/cart/items/${encodeURIComponent(item.dishId)}`, { method: "DELETE" });
        $("#preview").classList.add("hidden");
        await loadCart();
      } catch (error) { showToast(error.message); }
    });
    row.append(detail, price, remove);
    container.append(row);
  }
}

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
      card.append(info, button);
      list.append(card);
    }
  } catch (error) {
    list.textContent = error.message;
  }
}

$("#search-restaurants").addEventListener("click", () => loadRestaurants($("#restaurant-search").value.trim()));
$("#refresh-restaurants").addEventListener("click", () => loadRestaurants());
$("#refresh-orders").addEventListener("click", loadOrders);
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
    panel.className = "trace";
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = `${menu.items.length} safe menu items`;
    const body = document.createElement("div");
    for (const dish of menu.items.slice(0, 12)) {
      const row = document.createElement("div");
      row.className = "restaurant-card";
      const text = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = dish.name;
      const meta = document.createElement("p");
      meta.textContent = `₹${dish.price} · spice ${dish.spiceLevel}/5 · ${dish.prepTime} min`;
      text.append(title, meta);
      const add = document.createElement("button");
      add.className = "button primary";
      add.textContent = "Add";
      add.addEventListener("click", async () => {
        try {
          await request("/api/cart/items", { method: "POST", body: JSON.stringify({ dishId: dish.id, quantity: 1 }) });
          $("#preview").classList.add("hidden");
          await loadCart();
          showToast(`${dish.name} added`);
        } catch (error) { showToast(error.message); }
      });
      row.append(text, add);
      body.append(row);
    }
    details.append(summary, body);
    panel.append(details);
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

function appendTrace(name, input, result) {
  const details = document.createElement("details");
  details.className = "trace";
  const summary = document.createElement("summary");
  summary.textContent = `Tool · ${name}`;
  const pre = document.createElement("pre");
  pre.textContent = JSON.stringify(result === undefined ? input : { input, result }, null, 2);
  details.append(summary, pre);
  $("#chat").append(details);
  $("#chat").scrollTop = $("#chat").scrollHeight;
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
          appendTrace(payload.name, payload.input);
        } else if (eventName === "tool_result") {
          appendTrace(payload.name, undefined, payload.result);
          if (payload.name === "preview_order") showPreview(payload.result);
          if (payload.name === "place_order" && payload.result?.id) {
            activeOrderId = payload.result.id;
            $("#preview").classList.add("hidden");
            appendTrace("track_order", { orderId: activeOrderId }, { status: payload.result.status });
            await loadOrders();
          }
          await loadCart();
        } else if (eventName === "error") {
          throw new Error(payload.error);
        }
      }
    }
    if (!accumulated) assistantBubble.remove();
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
