"use client";

import { useState, type FormEvent } from "react";
import { Egg, Leaf, LogOut, Plus, ShieldCheck, X } from "lucide-react";
import { cities, diets, type Diet, type Profile, type ProfilePatch } from "@/lib/api";
import { useAuth } from "./auth-context";
import { SheetClose, SheetContent, SheetDescription, SheetTitle } from "./ui/sheet";

const commonAllergens = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export function allergenLabel(allergen: string) {
  return allergen === "tree_nut" ? "tree nuts" : allergen;
}

export function DietSymbol({ diet }: { diet: Diet }) {
  switch (diet) {
    case "veg":
      return <span className="grid size-4 place-items-center rounded-[3px] border border-emerald-700 text-emerald-700" aria-hidden="true"><span className="size-2 rounded-full bg-current" /></span>;
    case "nonveg":
      return <span className="grid size-4 place-items-center rounded-[3px] border border-rose-700 text-rose-700" aria-hidden="true"><span className="border-x-[4px] border-b-[7px] border-x-transparent border-b-current" /></span>;
    case "jain":
      return <Leaf size={16} className="text-amber-700" aria-hidden="true" />;
    case "eggetarian":
      return <Egg size={16} className="text-blue-700" aria-hidden="true" />;
  }
}

export function ProfileSheet({ profile, close, onCloseAutoFocus }: {
  profile: Profile;
  close: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { saveProfile, signOut } = useAuth();
  const [city, setCity] = useState(profile.city);
  const [address, setAddress] = useState(profile.address ?? "");
  const [diet, setDiet] = useState(profile.diet);
  const [allergens, setAllergens] = useState(profile.allergens);
  const [custom, setCustom] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function withCustom() {
    const tag = custom.trim().replace(/\s+/g, " ").toLowerCase();
    if (!tag || allergens.includes(tag)) return allergens;
    if (tag.length > 64 || allergens.length >= 32) {
      throw new Error("Use up to 32 allergen tags, each 64 characters or fewer.");
    }
    return [...allergens, tag];
  }

  function addCustom() {
    try {
      setAllergens(withCustom());
      setCustom("");
      setError("");
    } catch (error) {
      setError((error as Error).message);
    }
  }

  function toggleAllergen(value: string) {
    if (allergens.includes(value)) setAllergens(allergens.filter((allergen) => allergen !== value));
    else if (allergens.length < 32) setAllergens([...allergens, value]);
    else return setError("Use up to 32 allergen tags.");
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      const budget = Number(new FormData(event.currentTarget).get("budget"));
      const nextAddress = address.trim() || null;
      const nextAllergens = withCustom();
      const patch: ProfilePatch = {};
      if (city !== profile.city) patch.city = city;
      if (city !== profile.city || nextAddress !== profile.address) patch.address = nextAddress;
      if (diet !== profile.diet) patch.diet = diet;
      if (nextAllergens.length !== profile.allergens.length || nextAllergens.some((tag) => !profile.allergens.includes(tag))) {
        patch.allergens = nextAllergens;
      }
      if (budget !== profile.default_budget) patch.default_budget = budget;
      if (Object.keys(patch).length) await saveProfile(patch);
      close();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t save your profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SheetContent onCloseAutoFocus={onCloseAutoFocus}
      onEscapeKeyDown={(event) => { if (saving) event.preventDefault(); }}
      onInteractOutside={(event) => { if (saving) event.preventDefault(); }}>
      <div className="sheet-header">
        <div>
          <p className="eyebrow"><ShieldCheck size={14} aria-hidden="true" /> Your account</p>
          <SheetTitle className="paper-title mt-2 text-3xl">Safety profile</SheetTitle>
          <SheetDescription className="mt-1 text-sm text-muted-foreground">Genie uses these settings when choosing what to recommend.</SheetDescription>
        </div>
        <SheetClose className="icon-button" aria-label="Close safety profile" disabled={saving}><X size={20} /></SheetClose>
      </div>
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
        <fieldset disabled={saving} className="grid min-w-0 content-start gap-5 overflow-y-auto overscroll-contain px-6 py-5">
          <div className="grid gap-3 rounded-xl border border-border bg-muted/40 p-4">
            <span className="text-sm font-semibold">{profile.email ? profile.name : "Demo account"}</span>
            {profile.email && <span className="break-all text-xs text-muted-foreground">{profile.email}</span>}
          </div>
          <label className="field-label">Delivery city
            <select className="field" value={city} onChange={(event) => {
              setCity(event.target.value);
              setAddress(event.target.value === profile.city ? profile.address ?? "" : "");
            }}>
              {cities.map((city) => <option key={city}>{city}</option>)}
            </select>
          </label>
          <label className="field-label">Delivery address
            <textarea className="field min-h-20 resize-y py-2.5" autoComplete="street-address" maxLength={500} value={address}
              onChange={(event) => setAddress(event.target.value)} placeholder="Flat, building and street" />
          </label>
          <fieldset>
            <legend className="mb-2 text-sm font-bold">Diet</legend>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(diets) as Diet[]).map((option) => (
                <label key={option} className="diet-option">
                  <input className="absolute inset-0 size-full cursor-pointer opacity-0" type="radio" name="diet"
                    checked={diet === option} onChange={() => setDiet(option)} />
                  <DietSymbol diet={option} /> {diets[option]}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-bold">Allergens to avoid</legend>
            <p className="mt-1 text-xs text-muted-foreground">Select any that apply or add your own.</p>
            <div className="my-3 flex flex-wrap gap-1.5">
              {[...new Set([...commonAllergens, ...allergens])].map((allergen) => (
                <button className="allergen-chip" key={allergen} type="button" aria-pressed={allergens.includes(allergen)}
                  onClick={() => toggleAllergen(allergen)}>
                  {allergenLabel(allergen)}{allergens.includes(allergen) ? <X size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input className="field min-w-0" aria-label="Custom allergen" placeholder="Add a custom allergen" maxLength={64}
                value={custom} onChange={(event) => setCustom(event.target.value)} onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    addCustom();
                  }
                }} />
              <button className="button-secondary" type="button" disabled={!custom.trim()} onClick={addCustom}>Add</button>
            </div>
          </fieldset>
          <label className="field-label">Default budget (₹)
            <input className="field tabular-nums" type="number" inputMode="numeric" name="budget" min={1}
              max={2147483647} step={1} defaultValue={profile.default_budget} required />
          </label>
        </fieldset>
        <div className="sheet-footer">
          {error && <p className="form-error mb-2" role="alert">{error}</p>}
          <button className="button-primary w-full" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save preferences"}
          </button>
          <button className="button-secondary mt-2 w-full" type="button" disabled={saving} onClick={signOut}>
            <LogOut size={16} aria-hidden="true" /> Sign out
          </button>
        </div>
      </form>
    </SheetContent>
  );
}
