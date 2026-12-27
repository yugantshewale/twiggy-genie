"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, ChefHat, Leaf, LockKeyhole, Mail, Wallet, type LucideIcon } from "lucide-react";
import { api, cities, type EvaluationRequest, type TokenResponse } from "@/lib/api";
import { Brand } from "./brand";
import { useAuth } from "./auth-context";

const personas: { label: string; description: string; icon: LucideIcon; request: EvaluationRequest }[] = [
  { label: "Strict Jain, no peanuts", description: "Pune · ₹500", icon: Leaf, request: { city: "Pune", diet: "jain", allergens: ["peanut"], budget: 500 } },
  { label: "Vegetarian on a budget", description: "Bengaluru · ₹300", icon: Wallet, request: { city: "Bengaluru", diet: "veg", allergens: [], budget: 300 } },
  { label: "Non-vegetarian", description: "Mumbai · ₹900", icon: ChefHat, request: { city: "Mumbai", diet: "nonveg", allergens: [], budget: 900 } },
];

export function AuthScreen() {
  const { signIn, sessionExpired } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const signup = mode === "signup";

  async function run(label: string, request: () => Promise<void>) {
    setError("");
    setPending(label);
    try {
      await request();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Twiggy couldn’t complete this request. Try again.");
    } finally {
      setPending(null);
    }
  }

  function authenticate(label: string, request: () => Promise<TokenResponse>) {
    return run(label, () => signIn(request));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending !== null) return;
    const data = new FormData(event.currentTarget);
    const credentials = {
      email: String(data.get("email") ?? "").trim(),
      password: String(data.get("password") ?? ""),
    };
    if (!signup) {
      void authenticate("account", () => api.login(credentials));
      return;
    }
    if (credentials.password !== data.get("confirmPassword")) {
      setPasswordMismatch(true);
      event.currentTarget.querySelector<HTMLInputElement>("[name=confirmPassword]")?.focus();
      return;
    }
    const name = String(data.get("name") ?? "").trim();
    if (!name) {
      setError("Enter your name.");
      return;
    }
    void authenticate("account", () => api.signup({
      ...credentials,
      name,
      city: String(data.get("city") ?? ""),
    }));
  }

  return (
    <main className="auth-layout">
      <section className="auth-main">
        <header>
          <Brand />
        </header>
        <div className="auth-content" data-flow={signup ? "signup" : "login"}>
          <h1 className="text-[clamp(1.75rem,3vw,2.25rem)] leading-tight font-bold tracking-tight">
            {signup ? "Create your account" : "Log in to Twiggy"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {signup ? "Enter your details to start ordering with Genie." : "Find meals that fit your diet, allergies and budget."}
          </p>
          {sessionExpired && <p className="form-error mt-3" role="status">Your session expired. Log in again or open a new demo.</p>}
          <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted p-1" aria-label="Account options" role="group">
            {(["login", "signup"] as const).map((option) => (
              <button
                key={option}
                type="button"
                className="segment"
                aria-pressed={mode === option}
                disabled={pending !== null}
                onClick={() => {
                  if (option === mode) return;
                  setMode(option);
                  setError("");
                  setPasswordMismatch(false);
                }}
              >
                {option === "login" ? "Log in" : "Sign up"}
              </button>
            ))}
          </div>
          <form key={mode} className="mt-4 grid gap-3" onSubmit={submit}>
            <fieldset disabled={pending !== null}>
              <div className="grid gap-3">
                {signup && (
                  <label className="field-label">Name
                    <input className="field" name="name" autoComplete="name" placeholder="Your name" required maxLength={100} />
                  </label>
                )}
                <label className="field-label">Email address
                  <span className="relative">
                    <Mail className="auth-field-icon" size={18} aria-hidden="true" />
                    <input className="field" name="email" type="email" autoComplete="email" placeholder="you@example.com" required />
                  </span>
                </label>
                <div className={signup ? "grid items-start gap-3 sm:grid-cols-2" : undefined}>
                  <div className="min-w-0">
                    <label className="field-label">Password
                      <span className="relative">
                        <LockKeyhole className="auth-field-icon" size={18} aria-hidden="true" />
                        <input className="field" name="password" type="password" autoComplete={signup ? "new-password" : "current-password"}
                          onChange={() => setPasswordMismatch(false)}
                          aria-describedby={signup ? "signup-password-help" : undefined}
                          placeholder={signup ? undefined : "Enter your password"} minLength={signup ? 8 : 1} maxLength={128} required />
                      </span>
                    </label>
                    {signup && <p id="signup-password-help" className="mt-1 text-xs text-muted-foreground">At least 8 characters</p>}
                  </div>
                  {signup && (
                    <div className="min-w-0">
                      <label className="field-label">Confirm password
                        <input className="field" name="confirmPassword" type="password" autoComplete="new-password"
                          required maxLength={128} aria-invalid={passwordMismatch}
                          aria-describedby={passwordMismatch ? "signup-password-mismatch" : undefined}
                          onChange={() => setPasswordMismatch(false)} />
                      </label>
                      {passwordMismatch && <p id="signup-password-mismatch" className="mt-1 text-xs text-accent-ink" role="alert">Passwords don’t match.</p>}
                    </div>
                  )}
                </div>
                {signup && (
                  <label className="field-label">Delivery city
                    <select className="field" name="city" required defaultValue="">
                      <option value="" disabled>Select a city</option>
                      {cities.map((city) => <option key={city}>{city}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </fieldset>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" className="button-primary mt-1 min-h-12 py-2" disabled={pending !== null}>
              {signup ? (pending === "account" ? "Creating account…" : "Create account")
                : (pending === "account" ? "Logging in…" : "Log in")}
            </button>
          </form>
          {!signup && (
            <section className="mt-8 border-t border-border pt-4" aria-labelledby="demo-title">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 className="text-sm font-semibold" id="demo-title">Try a demo</h2>
                <span className="text-xs text-muted-foreground">No account needed</span>
              </div>
              <div className="mt-2 grid divide-y divide-border">
                {personas.map(({ label, description, icon: Icon, request }) => (
                  <button className="demo-option" key={label} type="button" disabled={pending !== null}
                    onClick={() => void authenticate(label, () => api.demoToken(request))}>
                    <Icon size={16} strokeWidth={1.75} className="shrink-0 text-accent-ink" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{label}</span>
                      <span className="block text-xs text-muted-foreground">{pending === label ? "Opening demo…" : description}</span>
                    </span>
                    <ArrowRight size={16} strokeWidth={1.5} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </section>
      <aside className="auth-art" aria-labelledby="art-title">
        <h2 id="art-title" className="paper-title max-w-[14ch] text-[clamp(3rem,5vw,4.5rem)] leading-[1.02]">
          Find dinner that fits
        </h2>
        <p className="mt-4 max-w-xs text-sm leading-relaxed text-[#fae1d3]">Tell Genie your budget and what’s off the menu. Order from nearby kitchens.</p>
      </aside>
    </main>
  );
}
