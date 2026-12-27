"use client";

import { ChevronLeft, ChevronRight, Plus, Star } from "lucide-react";
import { useState } from "react";
import { ApiError, type DishSummary, type RestaurantSummary } from "@/lib/api";
import { formatRupees } from "@/lib/chat";
import { DietSymbol } from "./profile-sheet";
import { UnavailableChatCard } from "./chat-card-boundary";

export type CatalogueEntry = { restaurant: RestaurantSummary; dishes: (DishSummary | null)[] } | null;

function DishCard({ dish, restaurant, milder, disabled, inCart, onAdd, onPreview }: {
  dish: DishSummary;
  restaurant: RestaurantSummary;
  milder: boolean;
  disabled: boolean;
  inCart: boolean;
  onAdd: (id: string, replace?: boolean) => Promise<void>;
  onPreview: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState(false);
  const [switching, setSwitching] = useState(false);
  const diet = dish.jain_friendly ? "jain" : dish.veg_type === "egg" ? "eggetarian" : dish.veg_type;
  const dietLabel = { veg: "Veg", nonveg: "Non-Veg", eggetarian: "Egg", jain: "Jain" }[diet];

  async function add(replace = false) {
    setAdding(true);
    setError("");
    setAdded(false);
    try {
      await onAdd(dish.id, replace);
      setSwitching(false);
      setAdded(true);
    } catch (error) {
      if (error instanceof ApiError && error.code === "cart_restaurant_conflict") {
        setSwitching(true);
      } else {
        setSwitching(false);
        setError(error instanceof Error ? error.message : "Couldn’t add this dish.");
      }
    } finally {
      setAdding(false);
    }
  }

  return (
    <li className="catalogue-card">
      <header>
        {milder && <p className="text-xs font-medium text-muted-foreground">Milder option</p>}
        <h3 className="catalogue-dish-name">{dish.name}</h3>
        <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">From {restaurant.name} · {restaurant.city}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>{restaurant.cuisine}</span>
          <span className="inline-flex items-center gap-1">
            <Star size={13} strokeWidth={1.5} aria-hidden="true" />
            <span className="sr-only">Rated</span> {restaurant.rating.toFixed(1)}
          </span>
        </p>
      </header>
      <div className="my-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1"><DietSymbol diet={diet} /> {dietLabel}</span>
        {dish.spice_level > 0 ? <span>Spice {dish.spice_level}/5</span> : milder && <span>No heat</span>}
        {dish.flavor_tags?.includes("tangy") && <span>Tangy</span>}
        {typeof dish.eta_minutes === "number" && <span className="tabular-nums">{dish.eta_minutes} min</span>}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-border pt-2">
        <span className="text-sm font-semibold">{formatRupees(dish.price)}</span>
        {!restaurant.is_open || !restaurant.deliverable
          ? <span className="text-xs text-muted-foreground">{restaurant.is_open ? "Outside delivery area" : "Closed"}</span>
          : <button type="button" className="catalogue-add catalogue-add-primary" aria-label={`Add ${dish.name}`} disabled={disabled || adding || switching}
              onClick={() => void add()}><Plus size={14} aria-hidden="true" /> {adding ? "Adding…" : "Add"}</button>}
      </div>
      {error && <p className="mt-1 text-xs font-bold text-accent-ink" role="alert">{error}</p>}
      {switching && <div className="mt-2 grid gap-1.5 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
        <p role="status">Your cart is from another restaurant. Replace those items with this dish?</p>
        <button type="button" className="catalogue-add justify-center" disabled={disabled || adding} onClick={() => void add(true)}>
          Replace cart &amp; add
        </button>
        <button type="button" className="button-secondary min-h-9 text-xs" disabled={adding} onClick={() => setSwitching(false)}>Keep my cart</button>
      </div>}
      {added && inCart && !error && <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
        <p className="text-xs font-bold text-emerald-800" role="status">Added to cart</p>
        <button type="button" className="catalogue-add" disabled={disabled} onClick={onPreview}>Preview checkout</button>
      </div>}
    </li>
  );
}

const pageSize = 4;

export function CatalogueCards({ entries, alternatives, menu, disabled, cartDishes, onAdd, onPreview }: {
  entries: CatalogueEntry[];
  alternatives: CatalogueEntry[];
  menu: boolean;
  disabled: boolean;
  cartDishes: ReadonlySet<string>;
  onAdd: (id: string, replace?: boolean) => Promise<void>;
  onPreview: () => void;
}) {
  const [page, setPage] = useState(0);
  const cards = [entries, alternatives].flatMap((group, index) => group.flatMap((entry) =>
    entry ? entry.dishes.map((dish) => ({ dish, restaurant: entry.restaurant, milder: index === 1 })) : [null],
  ));
  if (!cards.length) return null;
  const lastPage = Math.ceil(cards.length / pageSize) - 1;
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * pageSize;
  const end = Math.min(start + pageSize, cards.length);
  return (
    <section className="catalogue-results" aria-label={menu ? "Menu dish cards" : "Restaurant recommendations"}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {alternatives.length ? (entries.length ? "Spicy matches and milder options" : "Milder options") : "Matching dishes"}
        </h3>
        {lastPage > 0 && <div className="flex shrink-0 items-center gap-1">
          <span className="mr-1 text-xs text-muted-foreground" role="status">{start + 1}–{end} of {cards.length}</span>
          <button className="icon-button" type="button" aria-label="Previous dishes" disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} aria-hidden="true" /></button>
          <button className="icon-button" type="button" aria-label="More dishes" disabled={currentPage === lastPage}
            onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} aria-hidden="true" /></button>
        </div>}
      </div>
      <ul key={currentPage} className="catalogue-grid" aria-label="Matching dishes" tabIndex={0}>
        {cards.slice(start, end).map((entry, index) => entry?.dish
          ? <DishCard key={entry.dish.id} dish={entry.dish} restaurant={entry.restaurant} milder={entry.milder}
              disabled={disabled} inCart={cartDishes.has(entry.dish.id)} onAdd={onAdd} onPreview={onPreview} />
          : <li className="catalogue-card" key={`unavailable-${index}`}><UnavailableChatCard /></li>)}
      </ul>
    </section>
  );
}
