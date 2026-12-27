import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCartQuantity, canCancelOrder, orderEtaSeconds } from "../lib/commerce.ts";
import { orderToolOutput } from "../lib/chat.ts";

const cart = {
  restaurant_id: "R1",
  items: [{ dish_id: "D1", name: "Dosa", unit_price: 90, quantity: 2, line_total: 180 }],
  subtotal: 180, delivery_fee: 30, total_amount: 210,
};

test("optimistic quantity edits use line prices and clear the delivery fee when the last item is removed", () => {
  assert.deepEqual(applyCartQuantity(cart, "D1", 3), {
    ...cart, subtotal: 270, total_amount: 300, items: [{ ...cart.items[0], quantity: 3, line_total: 270 }],
  });
  assert.deepEqual(applyCartQuantity(cart, "D1", 0), {
    restaurant_id: null, items: [], subtotal: 0, delivery_fee: 0, total_amount: 0,
  });
  assert.equal(applyCartQuantity(cart, "D2", 1), cart);
  assert.equal(cart.items[0].quantity, 2);
});

test("ETA uses the original order time and cancellation closes at dispatch", () => {
  const order = { created_at: "2026-12-23T13:00:00Z", eta_minutes: 20 };
  assert.equal(orderEtaSeconds(order, Date.parse("2026-12-23T13:08:30Z")), 690);
  assert.equal(orderEtaSeconds(order, Date.parse("2026-12-23T13:23:30Z")), 0);
  assert.equal(canCancelOrder("PREPARING"), true);
  assert.equal(canCancelOrder("OUT_FOR_DELIVERY"), false);
  assert.equal(canCancelOrder("CANCELLED"), false);
});

test("a malformed order item cannot enter the shared cache through a tool result", () => {
  const order = {
    ...cart, id: "order-1", status: "PLACED", eta_minutes: 20,
    created_at: "2026-12-23T13:00:00Z", updated_at: "2026-12-23T13:00:00Z",
  };
  assert.deepEqual(orderToolOutput({ structuredContent: order }), order);
  assert.equal(orderToolOutput({ structuredContent: { ...order, items: [null] } }), undefined);
});
