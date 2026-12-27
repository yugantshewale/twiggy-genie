"use client";

import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { Bike, Check, CircleCheck, ClipboardList, CookingPot, PackageCheck, Radio } from "lucide-react";
import { span as MotionSpan } from "motion/react-m";
import { useReducedMotion } from "motion/react";
import { useId } from "react";
import type { OrderView } from "@/lib/api";
import { canCancelOrder, clockLabel, isActiveOrder, orderEtaSeconds } from "@/lib/commerce";
import { formatRupees } from "@/lib/chat";
import { useCancelOrder, useClock, useOrderConnection } from "./use-commerce";

const stages = [
  { status: "PLACED", label: "Placed", icon: ClipboardList },
  { status: "ACCEPTED", label: "Accepted", icon: PackageCheck },
  { status: "PREPARING", label: "Preparing", icon: CookingPot },
  { status: "OUT_FOR_DELIVERY", label: "Out for delivery", icon: Bike },
  { status: "DELIVERED", label: "Delivered", icon: CircleCheck },
] as const;

export function OrderTracker({ order, token, restaurantName }: {
  order: OrderView;
  token: string;
  restaurantName?: string;
}) {
  const headingId = useId();
  const reduceMotion = useReducedMotion();
  const cache = useQueryClient();
  const cancellation = useCancelOrder(token, order.id);
  const mutationKey = ["cancel-order", order.id];
  const cancelling = useIsMutating({ mutationKey }) > 0;
  const connection = useOrderConnection(order.id);
  const active = isActiveOrder(order.status);
  const cancelled = order.status === "CANCELLED";
  const eta = orderEtaSeconds(order, useClock(active));
  const current = stages.findIndex((stage) => stage.status === order.status);
  const connectionLabel = {
    connecting: "Connecting", live: "Live updates", retrying: "Reconnecting", unavailable: "Live updates unavailable",
  }[connection];

  return (
    <section className="order-tracker tabular-nums" aria-labelledby={headingId}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="eyebrow">{cancelled ? "Cancelled" : active ? "Track your order" : "Order delivered"}</p>
          <h3 className="mt-1 text-sm font-semibold wrap-anywhere" id={headingId}>{restaurantName ?? `Order #${order.id.slice(0, 8).toUpperCase()}`}</h3>
        </div>
        {active && <span className="order-live" data-live={connection === "live"}><Radio size={13} aria-hidden="true" /> {connectionLabel}</span>}
      </header>
      <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">
        {order.items.map(({ name, quantity }) => `${name} × ${quantity}`).join(", ")} · {formatRupees(order.total_amount)}
      </p>
      {!cancelled && (
        <ol className="order-stages" aria-label="Delivery progress">
          {stages.map(({ status, label, icon: Icon }, index) => {
            const reached = index <= current;
            const currentStep = index === current;
            return (
              <li key={status} data-reached={reached} aria-current={currentStep ? "step" : undefined}>
                <span className="order-stage-dot" aria-hidden="true">
                  {currentStep && active && connection === "live" && !reduceMotion && (
                    <MotionSpan className="order-stage-pulse" initial={{ transform: "scale(1)", opacity: 0.55 }}
                      animate={{ transform: ["scale(1)", "scale(1.55)"], opacity: [0.55, 0] }}
                      transition={{ duration: 1.35, repeat: Infinity, ease: "linear" }} />
                  )}
                  {index < current ? <Check size={14} /> : <Icon size={14} />}
                </span>
                <span>{label}</span>
              </li>
            );
          })}
        </ol>
      )}
      <div className="order-tracker-footer">
        {active ? (
          <>
            <div>
              <p className="text-xs text-muted-foreground" role="status">{stages[current]?.label ?? "Order in progress"}</p>
              <p className="text-sm font-semibold">{eta > 0 ? <>ETA <time>{clockLabel(eta)}</time></> : "Awaiting ETA update"}</p>
            </div>
            <button type="button" className="button-secondary order-cancel" disabled={!canCancelOrder(order.status) || cancelling}
              title={canCancelOrder(order.status) ? undefined : "Cancellation is unavailable after dispatch"}
              onClick={() => { if (!cache.isMutating({ mutationKey })) cancellation.mutate(); }}>
              {cancelling ? "Cancelling…" : "Cancel order"}
            </button>
          </>
        ) : <p className="text-xs font-bold text-muted-foreground">{cancelled ? "This order was cancelled." : "Your food has arrived."}</p>}
      </div>
      {cancellation.isError && !cancelled && <p className="form-error mt-2" role="alert">{cancellation.error.message}</p>}
    </section>
  );
}
