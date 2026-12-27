"use client";

import { ArrowRight, Clock3, Minus, Plus, ReceiptText, ShoppingBag, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, type KeyboardEvent, type MouseEvent } from "react";
import type { CartView, OrderView } from "@/lib/api";
import { formatRupees } from "@/lib/chat";
import { isActiveOrder } from "@/lib/commerce";
import { OrderTracker } from "./order-tracker";
import { LoadingRows } from "./loading-state";

export type CommerceTab = "cart" | "orders";

export function CommercePanel({
  tab, setTab, token, cart, orders, restaurants, cartLoading, ordersLoading, cartError, ordersError, editing, locked,
  onQuantity, onCheckout, retryCart, retryOrders,
}: {
  tab: CommerceTab;
  setTab: (tab: CommerceTab) => void;
  token: string;
  cart?: CartView;
  orders?: OrderView[];
  restaurants: Map<string, string>;
  cartLoading: boolean;
  ordersLoading: boolean;
  cartError?: string;
  ordersError?: string;
  editing: boolean;
  locked: boolean;
  onQuantity: (id: string, quantity: number) => void;
  onCheckout: () => void;
  retryCart: () => void;
  retryOrders: () => void;
}) {
  const id = useId();
  const tabButtons = useRef<Partial<Record<CommerceTab, HTMLButtonElement | null>>>({});
  const cartPanel = useRef<HTMLDivElement>(null);
  const movedFocus = useRef<string | null>(null);
  const count = cart?.items.reduce((total, item) => total + item.quantity, 0) ?? 0;
  const shownOrders = orders?.slice().sort((a, b) => Number(isActiveOrder(b.status)) - Number(isActiveOrder(a.status))) ?? [];
  const restaurant = cart?.restaurant_id ? restaurants.get(cart.restaurant_id) ?? `Restaurant ${cart.restaurant_id}` : undefined;

  useEffect(() => {
    if (editing || !movedFocus.current) return;
    if (document.activeElement === tabButtons.current.cart) {
      const buttons = cartPanel.current?.querySelectorAll<HTMLButtonElement>("button[data-cart-focus]");
      Array.from(buttons ?? []).find((button) => button.dataset.cartFocus === movedFocus.current)?.focus();
    }
    movedFocus.current = null;
  }, [editing, cartError, cart]);

  function changeQuantity(event: MouseEvent<HTMLButtonElement>, dishId: string, quantity: number) {
    if (quantity === 0 && document.activeElement === event.currentTarget) {
      movedFocus.current = event.currentTarget.dataset.cartFocus ?? null;
      tabButtons.current.cart?.focus();
    }
    onQuantity(dishId, quantity);
  }

  function selectTab(event: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "cart" : event.key === "End" ? "orders" : tab === "cart" ? "orders" : "cart";
    setTab(next);
    tabButtons.current[next]?.focus();
  }

  return (
    <section className="commerce-panel">
      <header className="commerce-panel-header">
        <p className="eyebrow">Cart and orders</p>
        <div role="tablist" aria-label="Cart and orders" className="commerce-tabs">
          {(["cart", "orders"] as const).map((name) => (
            <button key={name} ref={(element) => { tabButtons.current[name] = element; }} type="button" role="tab"
              id={`${id}-${name}`} aria-selected={name === tab} aria-controls={`${id}-panel-${name}`}
              tabIndex={name === tab ? 0 : -1} onClick={() => setTab(name)} onKeyDown={selectTab}>
              {name === "cart" ? <><ShoppingBag size={16} aria-hidden="true" /> Cart <span>{count}</span></> : <><ReceiptText size={16} aria-hidden="true" /> Orders</>}
            </button>
          ))}
        </div>
      </header>
      <div ref={cartPanel} role="tabpanel" id={`${id}-panel-cart`} aria-labelledby={`${id}-cart`} className="commerce-panel-tab" hidden={tab !== "cart"}>
        <div className="commerce-panel-scroll">
          {cartError && <div className="form-error" role="alert">
            {cartError} <button type="button" className="underline underline-offset-2" onClick={retryCart}>Refresh cart</button>
          </div>}
          {cartLoading ? <LoadingRows label="Loading your cart…" /> : cart?.items.length ? (
            <>
              <h2 className="text-base font-semibold wrap-anywhere">{restaurant}</h2>
              <ul className="cart-lines">
                {cart.items.map((item) => (
                  <li className="cart-line" key={item.dish_id}>
                    <div className="flex justify-between gap-3">
                      <span className="text-sm font-medium wrap-anywhere">{item.name}</span>
                      <span className="shrink-0 text-sm font-semibold">{formatRupees(item.line_total)}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="cart-stepper" aria-label={`Quantity for ${item.name}`}>
                        <button type="button" aria-label={`Decrease ${item.name} quantity`} disabled={locked} data-cart-focus={`decrease-${item.dish_id}`}
                          onClick={(event) => changeQuantity(event, item.dish_id, item.quantity - 1)}>
                          <Minus size={15} aria-hidden="true" />
                        </button>
                        <span className="tabular-nums" aria-live="polite">{item.quantity}</span>
                        <button type="button" aria-label={`Increase ${item.name} quantity`} disabled={locked || item.quantity >= 99} onClick={() => onQuantity(item.dish_id, item.quantity + 1)}>
                          <Plus size={15} aria-hidden="true" />
                        </button>
                      </div>
                      <button type="button" className="icon-button" aria-label={`Remove ${item.name}`} disabled={locked} data-cart-focus={`remove-${item.dish_id}`}
                        onClick={(event) => changeQuantity(event, item.dish_id, 0)}>
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : !cartError && (
            <div className="commerce-empty">
              <span className="commerce-icon"><ShoppingBag size={21} aria-hidden="true" /></span>
              <h2>Your cart is empty</h2>
              <p>Ask Genie for ideas or add a dish from its recommendations.</p>
            </div>
          )}
        </div>
        {cart && cart.items.length > 0 && (
          <footer className="commerce-panel-footer tabular-nums">
            <div><span>Subtotal</span><span>{formatRupees(cart.subtotal)}</span></div>
            <div><span>Delivery</span><span>{formatRupees(cart.delivery_fee)}</span></div>
            <div className="cart-total"><span>Total</span><span>{formatRupees(cart.total_amount)}</span></div>
            <button type="button" className="button-primary mt-2 w-full" disabled={locked} onClick={onCheckout}>
              Ask Genie to Preview &amp; Checkout <ArrowRight size={16} aria-hidden="true" />
            </button>
            {editing && <span role="status" className="sr-only">Updating cart</span>}
          </footer>
        )}
      </div>
      <div role="tabpanel" id={`${id}-panel-orders`} aria-labelledby={`${id}-orders`} className="commerce-panel-tab" hidden={tab !== "orders"}>
        <div className="commerce-panel-scroll">
          {ordersError && <div className="form-error" role="alert">{ordersError} <button type="button" className="underline underline-offset-2" onClick={retryOrders}>Refresh orders</button></div>}
          {ordersLoading ? <LoadingRows label="Loading your orders…" />
            : shownOrders.length ? shownOrders.map((order) => (
              <OrderTracker key={order.id} order={order} token={token} restaurantName={restaurants.get(order.restaurant_id)} />
            )) : !ordersError && <div className="commerce-empty">
              <span className="commerce-icon"><Clock3 size={21} aria-hidden="true" /></span>
              <h2>No orders yet</h2>
              <p>Follow your order here once Genie places it.</p>
            </div>}
        </div>
      </div>
    </section>
  );
}
