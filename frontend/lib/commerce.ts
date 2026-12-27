import type { CartView, OrderStatus, OrderView } from "./api.ts";

export function applyCartQuantity(cart: CartView, dishId: string, quantity: number): CartView {
  if (!cart.items.some((item) => item.dish_id === dishId)) return cart;
  const items = cart.items.flatMap((item) => item.dish_id !== dishId ? [item] : quantity === 0
    ? [] : [{ ...item, quantity, line_total: item.unit_price * quantity }]);
  const subtotal = items.reduce((total, item) => total + item.line_total, 0);
  const delivery_fee = items.length ? cart.delivery_fee : 0;
  return { restaurant_id: items.length ? cart.restaurant_id : null, items, subtotal, delivery_fee, total_amount: subtotal + delivery_fee };
}

export function isActiveOrder(status: OrderStatus) {
  return status !== "DELIVERED" && status !== "CANCELLED";
}

export function canCancelOrder(status: OrderStatus) {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}

export function orderEtaSeconds(order: Pick<OrderView, "created_at" | "eta_minutes">, now: number) {
  return secondsUntil(Date.parse(order.created_at) + order.eta_minutes * 60_000, now);
}

export function secondsUntil(deadline: number, now: number) {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function clockLabel(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
