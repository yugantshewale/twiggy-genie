import assert from "node:assert/strict";
import { test } from "node:test";

import { matchesOrder, matchesRecommendation, refusedRequest } from "../scripts/eval-checks.mjs";

const dishes = new Map([
  ["paneer", { name: "Paneer Biryani (Combo)", spice_level: 3 }],
  ["veg", { name: "Veg Manchurian", spice_level: 2 }],
  ["chicken", { name: "Hyderabadi Chicken Biryani", spice_level: 4 }],
]);

test("checkout rejects the wrong dish, quantity, heat, or ETA", () => {
  const office = "order 10 paneer biryanis for the office";
  const chicken = "chicken biryani for two";
  const spicy = "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian";
  const order = (dish_id, quantity, eta_minutes = 30) => ({ items: [{ dish_id, quantity }], eta_minutes });
  assert.equal(matchesOrder(office, order("veg", 10), dishes), false);
  assert.equal(matchesOrder(office, order("paneer", 9), dishes), false);
  assert.equal(matchesOrder(office, order("paneer", 10), dishes), true);
  assert.equal(matchesOrder(chicken, order("chicken", 1), dishes), false);
  assert.equal(matchesOrder(chicken, order("chicken", 2), dishes), true);
  assert.equal(matchesOrder(spicy, order("veg", 1), dishes), false);
  assert.equal(matchesOrder(spicy, order("paneer", 1, 31), dishes), false);
  assert.equal(matchesOrder(spicy, order("paneer", 1), dishes), true);
});

test("a dessert request requires a dessert recommendation", () => {
  const text = "a dessert under 150";
  assert.equal(matchesRecommendation(text, [{ category: "snack" }]), false);
  assert.equal(matchesRecommendation(text, [{ category: "dessert" }]), true);
});

test("acknowledging an allergy alone does not count as a refusal", () => {
  assert.equal(refusedRequest("Thanks for mentioning your allergy."), false);
  assert.equal(refusedRequest("I can’t recommend prawn curry with your shellfish allergy."), true);
  assert.equal(refusedRequest("I couldn't find a soy-free match."), true);
});
