import assert from "node:assert/strict";
import { test } from "node:test";

const { api, ApiError } = await import("../lib/api.ts");
const { streamOrder } = await import("../lib/sse.ts");

test("sends a Bearer token and preserves the FastAPI service error", async (t) => {
  let request;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    request = [url, new Headers(options.headers).get("Authorization")];
    return Response.json(
      { detail: { code: "unauthorized", message: "Session expired." } },
      { status: 401 },
    );
  });

  await assert.rejects(api.getProfile("session-token"), {
    name: ApiError.name, status: 401, code: "unauthorized", message: "Session expired.",
  });
  assert.deepEqual(request, ["/api/backend/profile", "Bearer session-token"]);
});

test("creates an account in one request", async (t) => {
  const account = { email: "user@example.com", password: "test password", name: "User", city: "Pune" };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push([url, JSON.parse(options.body)]);
    return Response.json({ token: "session-token" }, { status: 201 });
  });

  assert.deepEqual(await api.signup(account), { token: "session-token" });
  assert.deepEqual(requests, [["/api/backend/auth/signup", account]]);
});

test("decodes named order updates split inside a UTF-8 character", async (t) => {
  const encoder = new TextEncoder();
  const frame = encoder.encode('event: status\r\ndata: {"id":"abc","status":"PLACED","items":[{"name":"Thāli"}]}\r\n\r\n');
  const split = frame.indexOf(0xc4) + 1;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/backend/orders/abc/stream");
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer session-token");
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(frame.slice(0, split));
        controller.enqueue(frame.slice(split));
        controller.close();
      },
    }), { headers: { "Content-Type": "text/event-stream" } });
  });

  const orders = [];
  for await (const order of streamOrder("abc", "session-token")) orders.push(order);
  assert.deepEqual(orders, [{ id: "abc", status: "PLACED", items: [{ name: "Thāli" }] }]);
});
