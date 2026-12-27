"use client";

import { ArrowRight, ShoppingBag } from "lucide-react";
import type { CartView, DishSummary, OrderPreview, OrderView, RestaurantSummary } from "@/lib/api";
import { formatRupees, isChatTool, objectValue, orderToolOutput, toolName, toolOutput, type CheckoutData, type GenieMessage, type ToolPart } from "@/lib/chat";
import { CatalogueCards, type CatalogueEntry } from "./catalogue-cards";
import { CheckoutCard } from "./checkout-card";
import { OrderTracker } from "./order-tracker";

function catalogueEntry(restaurant: unknown, dishes: unknown): CatalogueEntry {
  const row = objectValue(restaurant);
  if (typeof row?.id !== "string" || typeof row.name !== "string" || typeof row.cuisine !== "string" ||
    typeof row.rating !== "number" || !Number.isFinite(row.rating) || typeof row.is_open !== "boolean" ||
    typeof row.deliverable !== "boolean" || !Array.isArray(dishes)) return null;

  return {
    restaurant: row as unknown as RestaurantSummary,
    dishes: dishes.map((value) => {
      const dish = objectValue(value);
      if (typeof dish?.id !== "string" || typeof dish.name !== "string" || typeof dish.price !== "number" ||
        !Number.isFinite(dish.price) || typeof dish.spice_level !== "number" || typeof dish.jain_friendly !== "boolean" ||
        (dish.veg_type !== "veg" && dish.veg_type !== "egg" && dish.veg_type !== "nonveg")) return null;
      return dish as unknown as DishSummary;
    }),
  };
}

function restaurantEntries(value: unknown): CatalogueEntry[] {
  return Array.isArray(value)
    ? value.map((restaurant: unknown) => catalogueEntry(restaurant, objectValue(restaurant)?.dishes))
    : [];
}

export function restaurantNames(messages: GenieMessage[]) {
  const names = new Map<string, string>();
  for (const message of messages) {
    for (const part of message.parts) {
      if (!isChatTool(part) || part.state !== "output-available") continue;
      const name = toolName(part);
      if (name !== "search_restaurants" && name !== "get_menu") continue;
      const output = toolOutput(part.output);
      const entries = name === "search_restaurants"
        ? [...(Array.isArray(output?.restaurants) ? output.restaurants : []),
          ...(Array.isArray(output?.milder_alternatives) ? output.milder_alternatives : [])]
        : [output?.restaurant];
      for (const entry of entries) {
        const restaurant = objectValue(entry);
        if (typeof restaurant?.id === "string" && typeof restaurant.name === "string") {
          names.set(restaurant.id, restaurant.name);
        }
      }
    }
  }
  return names;
}

export type ChatCardActions = {
  token: string;
  orders?: OrderView[];
  restaurants: Map<string, string>;
  disabled: boolean;
  cartDishes: ReadonlySet<string>;
  onAdd: (id: string, replace?: boolean) => Promise<void>;
  onPreview: () => void;
  onConfirm: () => void;
  onModify: () => void;
};

export function cartResult(part: ToolPart) {
  if (part.state !== "output-available" || !["add_to_cart", "set_cart_item", "view_cart"].includes(toolName(part))) return;
  const cart = toolOutput(part.output);
  if (!cart || !Array.isArray(cart.items) ||
    !cart.items.every((item) => item && typeof item.name === "string" && typeof item.line_total === "number") ||
    ![cart.subtotal, cart.total_amount, cart.delivery_fee].every(Number.isFinite)) return;
  return cart as unknown as CartView;
}

export function CartSummary({ cart, actions }: { cart: CartView; actions: ChatCardActions }) {
  return <section className="checkout-card tabular-nums" aria-label="Cart summary">
    <header className="flex items-center gap-2.5">
      <span className="commerce-icon"><ShoppingBag size={18} aria-hidden="true" /></span>
      <div>
        <h3 className="text-sm font-semibold">Cart summary</h3>
        {cart.restaurant_id && <p className="text-xs text-muted-foreground">{actions.restaurants.get(cart.restaurant_id) ?? `Restaurant ${cart.restaurant_id}`}</p>}
      </div>
    </header>
    {cart.items.length ? <>
      <ul className="checkout-lines">
        {cart.items.map((item) => <li key={item.dish_id}><span>{item.name} × {item.quantity}</span><span>{formatRupees(item.line_total)}</span></li>)}
        <li className="text-muted-foreground"><span>Delivery</span><span>{formatRupees(cart.delivery_fee)}</span></li>
      </ul>
      <div className="receipt-total"><span>Total</span><span>{formatRupees(cart.total_amount)}</span></div>
      <button className="button-primary mt-3" type="button" disabled={actions.disabled || !actions.cartDishes.size} onClick={actions.onPreview}>
        Preview checkout <ArrowRight size={15} aria-hidden="true" />
      </button>
    </> : <p className="mt-2 text-sm text-muted-foreground">Your cart is empty.</p>}
  </section>;
}

export function ChatCards({ part, checkout, actions }: { part: ToolPart; checkout?: CheckoutData; actions: ChatCardActions }) {
  if (part.state !== "output-available") return null;
  const name = toolName(part);
  if (name === "search_restaurants" || name === "get_menu") {
    const output = toolOutput(part.output);
    if (!output) return null;
    const menu = name === "get_menu";
    const entries = menu ? [catalogueEntry(output.restaurant, output.dishes)] : restaurantEntries(output.restaurants);
    const milder = restaurantEntries(output.milder_alternatives);
    return <CatalogueCards entries={entries} alternatives={milder} menu={menu} disabled={actions.disabled}
      cartDishes={actions.cartDishes} onAdd={actions.onAdd} onPreview={actions.onPreview} />;
  }
  if (name === "preview_order") {
    const output = toolOutput(part.output);
    if (typeof output?.confirmation_id !== "string" || typeof output.expires_at !== "string" || !Array.isArray(output.items)) return null;
    const preview = output as unknown as OrderPreview;
    return <CheckoutCard preview={preview} restaurant={actions.restaurants.get(preview.restaurant_id)}
      action={checkout?.stage === "preview" && checkout.confirmationId === preview.confirmation_id ? checkout : undefined}
      disabled={actions.disabled} onConfirm={actions.onConfirm} onModify={actions.onModify} />;
  }
  if (name === "place_order" || name === "track_order") {
    const output = orderToolOutput(part.output);
    if (!output) return null;
    const order = actions.orders?.find(({ id }) => id === output.id) ?? output;
    return <OrderTracker order={order} token={actions.token} restaurantName={actions.restaurants.get(order.restaurant_id)} />;
  }
  return null;
}
