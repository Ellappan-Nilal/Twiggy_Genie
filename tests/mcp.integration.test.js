import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

async function unusedPort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

test("authenticated Streamable HTTP MCP supports the full order confirmation contract", async () => {
  const port = await unusedPort();
  const modelPort = await unusedPort();
  const statePath = path.join(os.tmpdir(), `twiggy-mcp-${crypto.randomUUID()}.json`);
  let modelRequest;
  const modelServer = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      modelRequest = JSON.parse(body);
      response.writeHead(200, { "content-type": "text/event-stream" });
      const chunks = [
        'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"from Genie."}}]}\n\n',
        "data: [DONE]\n\n"
      ];
      chunks.forEach((chunk, index) => setTimeout(() => {
        response.write(chunk);
        if (index === chunks.length - 1) response.end();
      }, index * 10));
    });
  });
  await new Promise((resolve, reject) => {
    modelServer.once("error", reject);
    modelServer.listen(modelPort, "127.0.0.1", resolve);
  });
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: "",
      STATE_PATH: statePath,
      LLM_API_KEY: "integration-test-key",
      LLM_BASE_URL: `http://127.0.0.1:${modelPort}/v1`
    },
    stdio: "ignore"
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  let token = "";
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`Server exited before becoming ready (${child.exitCode})`);
      try {
        const response = await fetch(`${baseUrl}/api/health`);
        if (response.ok) {
          const health = await response.json();
          assert.equal(health.database, "json");
          assert.equal(health.restaurants, 120);
          assert.equal(health.dishes, 3000);
          ready = true;
          break;
        }
      } catch {}
      await delay(50);
    }
    assert.equal(ready, true, "server should become ready");

    const page = await fetch(baseUrl);
    assert.match(await page.text(), /Twiggy Genie/);
    const tokenResponse = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 })
    });
    assert.equal(tokenResponse.status, 201);
    const tokenPayload = await tokenResponse.json();
    assert.deepEqual(Object.keys(tokenPayload), ["token"]);
    token = tokenPayload.token;

    const profileUpdate = await fetch(`${baseUrl}/api/profile`, {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ address: "14 Example Street", allergens: ["peanuts"] })
    });
    assert.equal(profileUpdate.status, 200);
    const chat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ sessionId: "stream-test", message: "hello" })
    });
    assert.equal(chat.status, 200);
    const chatEvents = await chat.text();
    const streamedText = [...chatEvents.matchAll(/data: (\{[^\n]+\})/g)]
      .map((match) => JSON.parse(match[1]))
      .filter((payload) => typeof payload.text === "string")
      .map((payload) => payload.text)
      .join("");
    assert.equal((chatEvents.match(/event: delta/g) || []).length, 2);
    assert.equal(streamedText, "Hello from Genie.");
    const serializedPrompt = JSON.stringify(modelRequest.messages);
    assert.equal(serializedPrompt.includes("14 Example Street"), false);
    assert.equal(serializedPrompt.includes('"peanuts"'), false);

    const unauthorized = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    });
    assert.equal(unauthorized.status, 401);

    async function mcp(method, params, id) {
      const response = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params })
      });
      assert.equal(response.status, 200);
      return response.json();
    }

    await mcp("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "twiggy-test", version: "1.0.0" }
    }, 1);
    const listed = await mcp("tools/list", {}, 2);
    const names = listed.result.tools.map((tool) => tool.name);
    for (const required of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) {
      assert.ok(names.includes(required), `missing MCP tool ${required}`);
    }

    async function callTool(name, args, id) {
      const response = await mcp("tools/call", { name, arguments: args }, id);
      return response.result;
    }
    const invalidOrder = await callTool("place_order", { confirmationId: "not-a-confirmation" }, 3);
    assert.equal(invalidOrder.isError, true);

    const restaurantsTool = await callTool("search_restaurants", { city: "Bengaluru", openOnly: true, maxPrice: 300 }, 4);
    const restaurants = JSON.parse(restaurantsTool.structuredContent.result);
    assert.ok(restaurants.length);
    const menuTool = await callTool("get_menu", { restaurantId: restaurants[0].id }, 5);
    const menu = JSON.parse(menuTool.structuredContent.result);
    const dish = menu.items.find((item) => item.veg && item.price <= 300);
    assert.ok(dish, "a safe item should be available");
    await callTool("add_to_cart", { dishId: dish.id, quantity: 1 }, 6);
    const cartTool = await callTool("view_cart", {}, 7);
    assert.equal(JSON.parse(cartTool.structuredContent.result).itemCount, 1);
    const budgetTool = await callTool("preview_order", { maxTotal: dish.price - 1 }, 8);
    const budgetResult = JSON.parse(budgetTool.structuredContent.result);
    assert.equal(budgetResult.exceedsBudget, true);
    assert.equal(budgetResult.confirmationId, undefined);
    const previewTool = await callTool("preview_order", {}, 9);
    const preview = JSON.parse(previewTool.structuredContent.result);
    assert.ok(preview.confirmationId);
    const orderTool = await callTool("place_order", { confirmationId: preview.confirmationId }, 10);
    const order = JSON.parse(orderTool.structuredContent.result);
    assert.equal(order.status, "PLACED");
    assert.deepEqual(order.payment, {
      method: "cash_on_delivery",
      status: "DUE_ON_DELIVERY"
    });
    const ordersResponse = await fetch(`${baseUrl}/api/orders`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(ordersResponse.status, 200);
    assert.equal((await ordersResponse.json())[0].id, order.id);

    await callTool("add_to_cart", { dishId: dish.id, quantity: 1 }, 12);
    const demoPreviewTool = await callTool("preview_order", {}, 13);
    const demoPreview = JSON.parse(demoPreviewTool.structuredContent.result);
    const demoOrderResponse = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        confirmationId: demoPreview.confirmationId,
        paymentMethod: "demo_card"
      })
    });
    assert.equal(demoOrderResponse.status, 201);
    assert.deepEqual((await demoOrderResponse.json()).payment, {
      method: "demo_card",
      status: "SIMULATED"
    });
    const replay = await callTool("place_order", { confirmationId: preview.confirmationId }, 11);
    assert.equal(replay.isError, true);
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await new Promise((resolve) => modelServer.close(resolve));
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  }
});

test("Genie falls back to safe catalogue chat and still requires explicit order confirmation", async () => {
  const port = await unusedPort();
  const statePath = path.join(os.tmpdir(), `twiggy-local-chat-${crypto.randomUUID()}.json`);
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: "",
      STATE_PATH: statePath,
      LLM_API_KEY: ""
    },
    stdio: "ignore"
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  let token = "";
  try {
    let ready = false;
    for (let attempt = 0; attempt < 160; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`Server exited before becoming ready (${child.exitCode})`);
      try {
        const response = await fetch(`${baseUrl}/api/health`);
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {}
      await delay(50);
    }
    assert.equal(ready, true, "server should become ready");

    const tokenResponse = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: ["peanuts"], city: "Bengaluru", budget: 500 })
    });
    assert.equal(tokenResponse.status, 201);
    token = (await tokenResponse.json()).token;

    async function chat(message) {
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ sessionId: "local-chat-test", message })
      });
      assert.equal(response.status, 200);
      return response.text();
    }

    const recommendationsResponse = await chat("Spicy vegetarian food under ₹300 without peanuts");
    const recommendationEvent = [...recommendationsResponse.matchAll(/event: recommendations\ndata: ([^\n]+)/g)]
      .map((match) => JSON.parse(match[1]))[0];
    assert.ok(recommendationEvent?.items.length, "local mode should recommend catalogue dishes");
    const recommendedDishKeys = recommendationEvent.items.map((item) =>
      `${item.restaurantId}:${item.name.normalize("NFKC").trim().toLowerCase()}`);
    assert.equal(new Set(recommendedDishKeys).size, recommendedDishKeys.length, "same dish from one restaurant should appear only once");
    assert.ok(recommendationEvent.items.every((item) => item.price <= 300));
    assert.ok(recommendationEvent.items.every((item) => item.veg && item.spiceLevel >= 4));
    assert.ok(recommendationEvent.items.every((item) => !item.allergens.includes("peanut") && !item.allergens.includes("peanuts")));
    assert.match(recommendationsResponse, /local catalogue/);

    const item = recommendationEvent.items[0];
    const addResponse = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ dishId: item.id, quantity: 1 })
    });
    assert.equal(addResponse.status, 200);
    assert.deepEqual(await (await fetch(`${baseUrl}/api/orders`, {
      headers: { authorization: `Bearer ${token}` }
    })).json(), []);

    const previewResponse = await chat("Preview my order");
    assert.match(previewResponse, /event: tool_result/);
    assert.match(previewResponse, /Order preview ready/);
    assert.deepEqual(await (await fetch(`${baseUrl}/api/orders`, {
      headers: { authorization: `Bearer ${token}` }
    })).json(), []);

    const confirmationResponse = await chat("Yes");
    assert.match(confirmationResponse, /Your order is placed/);
    const orders = await (await fetch(`${baseUrl}/api/orders`, {
      headers: { authorization: `Bearer ${token}` }
    })).json();
    assert.equal(orders.length, 1);
    assert.equal(orders[0].status, "PLACED");
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("exit", resolve));
    }
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  }
});
