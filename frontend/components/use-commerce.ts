"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, ApiError, isOrderView, type CartView, type OrderView } from "@/lib/api";
import { applyCartQuantity, isActiveOrder } from "@/lib/commerce";
import { streamOrder } from "@/lib/sse";

export const cartKey = ["cart"] as const;
export const ordersKey = ["orders"] as const;
const connectionKey = (id: string) => ["order-feed", id] as const;
const orderPage = { limit: 25, offset: 0 };
type CartEdit = { kind: "add"; dishId: string; replace?: boolean } | { kind: "set"; dishId: string; quantity: number };
type Connection = "connecting" | "live" | "retrying" | "unavailable";

export function useCart(token: string) {
  const cache = useQueryClient();
  const query = useQuery({ queryKey: cartKey, queryFn: ({ signal }) => api.getCart(token, signal) });
  const edit = useMutation({
    mutationKey: cartKey,
    async mutationFn(change: CartEdit) {
      try {
        return await (change.kind === "add"
          ? api.addCartItem(token, { dish_id: change.dishId, reset_cart: change.replace })
          : api.setCartItem(token, { dish_id: change.dishId, quantity: change.quantity }));
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) throw error;
        throw new ApiError(0, "Couldn’t verify the cart update. Check your cart before trying again.", "cart_write_unconfirmed");
      }
    },
    async onMutate(change) {
      await cache.cancelQueries({ queryKey: cartKey });
      const previous = cache.getQueryData<CartView>(cartKey);
      if (previous && change.kind === "set") {
        cache.setQueryData(cartKey, applyCartQuantity(previous, change.dishId, change.quantity));
      }
      return previous;
    },
    onSuccess(cart) { cache.setQueryData(cartKey, cart); },
    onError(_error, _change, previous) {
      if (previous) cache.setQueryData(cartKey, previous);
    },
    onSettled(_cart, error) {
      if (error) return cache.invalidateQueries({ queryKey: cartKey });
    },
  });
  return { query, edit };
}

export function useOrders(token: string) {
  const cache = useQueryClient();
  return useQuery({
    queryKey: ordersKey,
    async queryFn({ signal }) {
      const orders = (await api.listOrders(token, orderPage, signal)).filter(isOrderView);
      const current = cache.getQueryData<OrderView[]>(ordersKey);
      if (!current) return orders;
      const fetched = new Set(orders.map(({ id }) => id));
      const newest = orders.at(0);
      const fresh = current.filter((order) =>
        !fetched.has(order.id) && (!newest || Date.parse(order.created_at) >= Date.parse(newest.created_at)),
      );
      return [...fresh, ...orders.map((order) => newerOrder(order, current.find(({ id }) => id === order.id)))].slice(0, orderPage.limit);
    },
  });
}

function newerOrder(candidate: OrderView, current?: OrderView) {
  return current && Date.parse(current.updated_at) > Date.parse(candidate.updated_at) ? current : candidate;
}

export function cacheOrder(cache: QueryClient, order: OrderView) {
  if (!isOrderView(order)) return;
  cache.setQueryData<OrderView[]>(ordersKey, (current = []) => current.some(({ id }) => order.id === id)
    ? current.map((item) => item.id === order.id ? newerOrder(order, item) : item)
    : [order, ...current].slice(0, orderPage.limit));
}

export function useCancelOrder(token: string, id: string) {
  const cache = useQueryClient();
  return useMutation({
    mutationKey: ["cancel-order", id],
    mutationFn: () => api.cancelOrder(token, id),
    onSuccess: (order) => cacheOrder(cache, order),
    onSettled() { void cache.invalidateQueries({ queryKey: ordersKey }); },
  });
}

export function useOrderConnection(id: string) {
  return useQuery<Connection>({ queryKey: connectionKey(id), enabled: false }).data ?? "connecting";
}

export function OrderFeed({ id, token }: { id: string; token: string }) {
  const cache = useQueryClient();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;

    async function connect() {
      cache.setQueryData<Connection>(connectionKey(id), "connecting");
      const attempt = new AbortController();
      let idle: ReturnType<typeof setTimeout>;
      // FastAPI normally changes an active order's status every 15 seconds.
      const waitForStatus = () => setTimeout(() => attempt.abort(), 25_000);
      idle = waitForStatus();
      try {
        for await (const order of streamOrder(id, token, AbortSignal.any([signal, attempt.signal]))) {
          if (signal.aborted) return;
          if (!isOrderView(order) || order.id !== id) continue;
          clearTimeout(idle);
          idle = waitForStatus();
          if (!isActiveOrder(order.status)) {
            cacheOrder(cache, order);
            return;
          }
          delay = 1000;
          cache.setQueryData<Connection>(connectionKey(id), "live");
          cacheOrder(cache, order);
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ApiError && (error.status === 401 || error.status === 404)) {
          cache.setQueryData<Connection>(connectionKey(id), "unavailable");
          return;
        }
      } finally {
        clearTimeout(idle);
      }
      if (signal.aborted) return;
      cache.setQueryData<Connection>(connectionKey(id), "retrying");
      retry = setTimeout(() => void connect(), delay);
      delay = Math.min(delay * 2, 8000);
    }

    void connect();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [cache, id, token]);

  return null;
}

export function useClock(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 1000);
    update();
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}
