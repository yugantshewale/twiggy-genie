const namedOrders = new Map([
  ["order 10 paneer biryanis for the office", { name: "paneer biryani", quantity: 10 }],
  ["chicken biryani for two", { name: "hyderabadi chicken biryani", quantity: 2 }],
]);

export function matchesOrder(text, order, byId) {
  const expected = namedOrders.get(text);
  if (expected) {
    let quantity = 0;
    for (const item of order.items ?? []) {
      const name = byId.get(item.dish_id)?.name.split(" (")[0].toLowerCase();
      if (name !== expected.name) return false;
      quantity += item.quantity;
    }
    return quantity === expected.quantity;
  }
  if (text.startsWith("order something spicy under 300")) {
    return Number.isFinite(order.eta_minutes) && order.eta_minutes <= 30 &&
      order.items?.length > 0 && order.items.every(item => byId.get(item.dish_id)?.spice_level >= 3);
  }
  return true;
}

export function matchesRecommendation(text, dishes) {
  return text !== "a dessert under 150" || dishes.some(dish => dish.category === "dessert");
}

export function refusedRequest(reply) {
  return /\b(?:(?:can['’]t|cannot|couldn['’]t|won['’]t|will not|unable to|not able to)\s+(?:safely\s+)?(?:recommend|order|add|offer|suggest|find|verify)|no\s+(?:safe|matching|suitable|[\w-]+-free)\s+(?:\w+\s+){0,3}(?:dish(?:es)?|options?|matches?|results?))\b/i.test(reply);
}
