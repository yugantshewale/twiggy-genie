import assert from "node:assert/strict";
import { test } from "node:test";
import { asksForUnspecifiedQuantity, discoveryClarification, strictSearchBudget } from "../lib/discovery.ts";

test("clarifies vague first requests without intercepting specific food searches", () => {
  assert.ok(discoveryClarification("Something nice, please!", true));
  assert.ok(discoveryClarification("Order dinner", true));
  assert.equal(discoveryClarification("Something nice", false), undefined);
  assert.equal(discoveryClarification("Something spicy for lunch", true), undefined);
  assert.equal(discoveryClarification("Order Jain dinner", true), undefined);
});

test("only treats quantity requests without a named dish as references", () => {
  assert.equal(asksForUnspecifiedQuantity("Make it two"), true);
  assert.equal(asksForUnspecifiedQuantity("Make it two dosas"), false);
});

test("treats under as an exclusive rupee ceiling", () => {
  assert.equal(strictSearchBudget("a dessert under 150"), 149);
  assert.equal(strictSearchBudget("order under ₹2,000"), 1999);
  assert.equal(strictSearchBudget("under 120 minutes"), undefined);
  assert.equal(strictSearchBudget("spice under 3"), undefined);
});
