import { Check, ChevronDown, CircleAlert, LoaderCircle, ShieldAlert } from "lucide-react";
import { formatRupees, objectValue, toolFailure, toolName, toolOutput, type ToolPart } from "@/lib/chat";

const labels: Record<string, string> = {
  search_restaurants: "Search restaurants",
  get_menu: "Read menu",
  add_to_cart: "Add to cart",
  set_cart_item: "Update cart",
  view_cart: "Check cart",
  preview_order: "Preview checkout",
  place_order: "Place order",
  track_order: "Track order",
  cancel_order: "Cancel order",
};

const guardrails: Record<string, string> = {
  allergen_blocked: "Contains a blocked allergen",
  diet_blocked: "Doesn’t match your diet",
  restaurant_closed: "Restaurant is closed",
};

function summary(name: string, input?: Record<string, unknown>, output?: Record<string, unknown>) {
  const count = (value: unknown) => Array.isArray(value) ? value.length : 0;
  if (!output) return labels[name] ?? "Twiggy action";
  if (name === "search_restaurants") {
    const options = count(output.restaurants);
    const alternatives = count(output.milder_alternatives);
    const city = typeof input?.city === "string" ? ` in ${input.city}` : "";
    if (alternatives) return `Searched restaurants${city} · Includes milder options`;
    return `Searched restaurants${city} · ${options} safe ${options === 1 ? "option" : "options"}`;
  }
  if (name === "get_menu") return `Read menu · ${count(output.dishes)} matching dishes`;
  if (name === "view_cart") return `Checked cart · ${count(output.items)} line items`;
  if (name === "preview_order" && typeof output.total_amount === "number") {
    return `Preview ready · ${formatRupees(output.total_amount)}`;
  }
  if (name === "add_to_cart" && Array.isArray(output.items)) {
    const item = output.items.map(objectValue).find((entry) => entry?.dish_id === input?.dish_id);
    if (typeof item?.name === "string") return `Added ${item.name} × ${input?.quantity ?? 1} to cart`;
    return "Added item to cart";
  }
  if (name === "set_cart_item") return input?.quantity === 0 ? "Removed item from cart" : "Updated cart quantity";
  if (name === "place_order") return "Order placed";
  if (name === "track_order") return "Checked order status";
  if (name === "cancel_order") return "Order cancelled";
  return labels[name] ?? "Twiggy action completed";
}

export function ChatTool({ part, running }: { part: ToolPart; running: boolean }) {
  const name = toolName(part);
  const input = objectValue(part.input);
  const raw = part.state === "output-available" ? part.output : undefined;
  const output = toolOutput(raw);
  const failure = toolFailure(raw);
  const blocked = failure?.code && guardrails[failure.code];
  const failed = part.state === "output-error" || part.state === "output-denied" || Boolean(failure);
  const incomplete = !failed && part.state !== "output-available";
  const active = incomplete && running;
  const Icon = active ? LoaderCircle : blocked ? ShieldAlert : failed || incomplete ? CircleAlert : Check;
  const label = incomplete && !active ? `${labels[name] ?? "Twiggy action"} · No result`
    : blocked ? `Blocked by safety guardrail: ${blocked}` : failed
    ? `${labels[name] ?? "Twiggy action"} · ${failure?.message ?? "Couldn’t complete"}`
    : summary(name, input, output);

  return (
    <div className="my-2 max-w-full">
      <details className="group min-w-0">
        <summary className="tool-trace" data-state={active ? "running" : failed || incomplete ? "blocked" : "done"}>
          <Icon size={15} className={active ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />
          <span className="min-w-0 wrap-anywhere">{active ? `${label}…` : label}</span>
          <ChevronDown size={14} className="ml-auto shrink-0 group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="mt-1.5 grid gap-2 rounded-xl border border-border bg-card p-3 text-xs">
          <span className="font-bold">Input</span>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere">{JSON.stringify(part.input ?? null, null, 2)}</pre>
          <span className="font-bold">Output</span>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere">{part.state === "output-error"
            ? part.errorText : raw === undefined ? (active ? "Running…" : "Unavailable") : JSON.stringify(raw, null, 2)}</pre>
        </div>
      </details>
    </div>
  );
}
