"use client";

import { ArrowRight, Clock3, ReceiptText, ShieldAlert } from "lucide-react";
import type { OrderPreview } from "@/lib/api";
import { formatRupees, type CheckoutData } from "@/lib/chat";
import { clockLabel, secondsUntil } from "@/lib/commerce";
import { useClock } from "./use-commerce";

export function CheckoutCard({ preview, restaurant, action, disabled, onConfirm, onModify }: {
  preview: OrderPreview;
  restaurant?: string;
  action?: CheckoutData;
  disabled: boolean;
  onConfirm: () => void;
  onModify: () => void;
}) {
  const deadline = Date.parse(preview.expires_at);
  const now = useClock(Boolean(action));
  const remaining = secondsUntil(deadline, now);
  const available = action?.confirmationId === preview.confirmation_id && remaining > 0;

  return (
    <section aria-label="Order preview" className="checkout-card tabular-nums">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="commerce-icon"><ReceiptText size={18} aria-hidden="true" /></span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">Review your order</h3>
            <p className="text-xs text-muted-foreground wrap-anywhere">{restaurant ?? `Restaurant ${preview.restaurant_id}`} · {preview.eta_minutes} min ETA</p>
          </div>
        </div>
        {action && <span className="eta-chip"><Clock3 size={13} aria-hidden="true" />
          {remaining > 0 ? <>Expires in <time aria-label="Time remaining">{clockLabel(remaining)}</time></> : "Expired"}
        </span>}
      </header>
      {preview.requires_high_value_confirm && <p className="checkout-warning">
        <ShieldAlert size={17} aria-hidden="true" /> {formatRupees(preview.total_amount)} is above ₹2,000. Two confirmations are required.
      </p>}
      <ul className="checkout-lines">
        {preview.items.map((item) => (
          <li key={item.dish_id}>
            <span className="min-w-0 wrap-anywhere">{item.name} <span className="text-muted-foreground">× {item.quantity}</span></span>
            <span className="shrink-0">{formatRupees(item.line_total)}</span>
          </li>
        ))}
        <li className="text-muted-foreground"><span>Subtotal</span><span>{formatRupees(preview.subtotal)}</span></li>
        <li className="text-muted-foreground"><span>Delivery</span><span>{formatRupees(preview.delivery_fee)}</span></li>
      </ul>
      <div className="receipt-total"><span>Total</span><span>{formatRupees(preview.total_amount)}</span></div>
      <p className="mt-2 text-xs text-muted-foreground wrap-anywhere">Confirmation ID: {preview.confirmation_id}</p>
      <div className="mt-3 grid gap-2 min-[26rem]:grid-cols-2">
        <button className="button-primary" type="button" disabled={!available || disabled}
          onClick={() => { if (deadline > Date.now()) onConfirm(); }}>
          Yes, place order <ArrowRight size={16} aria-hidden="true" />
        </button>
        <button className="button-secondary" type="button" onClick={onModify}>Edit cart</button>
      </div>
      {!available && <p className="mt-2 text-xs text-muted-foreground">
        {action && !remaining ? "This preview expired. Request a new one to check out." : "This preview is inactive. Request a fresh preview to check out."}
      </p>}
    </section>
  );
}

export function SecondConfirmation({ action, disabled, onConfirm }: {
  action: CheckoutData;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const remaining = secondsUntil(action.expiresAt, useClock(true));
  return (
    <div className="checkout-second">
      <button className="button-primary" type="button" disabled={disabled || !remaining}
        onClick={() => { if (action.expiresAt > Date.now()) onConfirm(); }}>
        Confirm again <ArrowRight size={16} aria-hidden="true" />
      </button>
      <span className="text-xs font-bold tabular-nums">{remaining ? `Expires in ${clockLabel(remaining)}` : "Preview expired"}</span>
    </div>
  );
}
