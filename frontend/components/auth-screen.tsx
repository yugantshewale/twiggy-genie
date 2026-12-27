"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, ChefHat, Leaf, LockKeyhole, Mail, Wallet, type LucideIcon } from "lucide-react";
import { api, cities, type EvaluationRequest, type SignupChallenge, type TokenResponse } from "@/lib/api";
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
  const [challenge, setChallenge] = useState<SignupChallenge | null>(null);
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

  function sendCode(email: string) {
    return run("code", async () => {
      setChallenge(await api.sendSignupCode(email));
    });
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
    if (!challenge) {
      void sendCode(credentials.email);
      return;
    }
    void authenticate("account", () => api.signup({
      ...credentials,
      ...challenge,
      name,
      city: String(data.get("city") ?? ""),
      code: String(data.get("code") ?? ""),
    }));
  }

  return (
    <main className="auth-layout">
      <section className="auth-main">
        <header>
          <Brand />
        </header>
        <div className="auth-content" data-flow={signup ? "signup" : "login"}>
          {signup && <p className="mb-2 text-xs font-semibold text-accent-ink">Step {challenge ? "2" : "1"} of 2</p>}
          <h1 className="text-[clamp(1.75rem,3vw,2.25rem)] leading-tight font-bold tracking-tight">
            {challenge ? "Verify your email" : signup ? "Create your account" : "Log in to Twiggy"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {challenge
              ? <>We sent a code to <strong className="block wrap-anywhere">{challenge.email}</strong></>
              : signup ? "Add your details, then confirm your email with a code." : "Find meals that fit your diet, allergies and budget."}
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
                  setChallenge(null);
                  setError("");
                  setPasswordMismatch(false);
                }}
              >
                {option === "login" ? "Log in" : "Sign up"}
              </button>
            ))}
          </div>
          <form key={mode} className="mt-4 grid gap-3" onSubmit={submit}>
            <fieldset hidden={challenge !== null} disabled={pending !== null}>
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
            {challenge && (
              <div>
                <label className="field-label">Verification code
                  <input key={challenge.challenge_id} className="field auth-code" name="code" inputMode="numeric"
                    autoComplete="one-time-code" aria-describedby="signup-code-help"
                    pattern="[0-9]{6}" maxLength={6} autoFocus required />
                </label>
                <p id="signup-code-help" className="mt-2 text-xs text-muted-foreground">Enter the 6-digit code within 10 minutes.</p>
              </div>
            )}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" className="button-primary mt-1 min-h-12 py-2" disabled={pending !== null}>
              {pending === "account" ? (challenge ? "Checking code…" : "Logging in…") : pending === "code" ? "Sending code…" :
                 challenge ? "Verify and create account" : signup ? "Send verification code" : "Log in"}
            </button>
            {challenge && (
              <div className="flex flex-wrap gap-x-4 text-sm font-semibold text-accent-ink">
                <button type="button" className="min-h-11 underline underline-offset-4" disabled={pending !== null}
                  onClick={() => void sendCode(challenge.email)}>Resend code</button>
                <button type="button" className="min-h-11 underline underline-offset-4" disabled={pending !== null}
                  onClick={() => { setChallenge(null); setError(""); }}>Change email</button>
              </div>
            )}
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
