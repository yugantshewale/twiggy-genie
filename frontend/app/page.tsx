"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChevronDown, Radio, ShieldCheck, ShoppingBag, UserRound } from "lucide-react";
import { domAnimation, LazyMotion } from "motion/react";
import { AuthScreen } from "@/components/auth-screen";
import { useAuth } from "@/components/auth-context";
import { Brand } from "@/components/brand";
import { allergenLabel, ProfileSheet } from "@/components/profile-sheet";
import { ChatCanvas } from "@/components/chat-canvas";
import { WorkspaceLoading } from "@/components/loading-state";
import { Sheet } from "@/components/ui/sheet";
import { type CommerceTab } from "@/components/commerce-panel";
import { OrderFeed, useOrders } from "@/components/use-commerce";
import { useWorkspaceViewport } from "@/components/use-workspace-viewport";
import { diets, type Profile } from "@/lib/api";
import { formatRupees } from "@/lib/chat";
import { isActiveOrder } from "@/lib/commerce";

function Workspace({ profile, token }: { profile: Profile; token: string }) {
  const [cache] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
  }));
  return (
    <QueryClientProvider client={cache}>
      <LazyMotion features={domAnimation} strict><WorkspaceLayout profile={profile} token={token} /></LazyMotion>
    </QueryClientProvider>
  );
}

function WorkspaceLayout({ profile, token }: { profile: Profile; token: string }) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [desktop, setDesktop] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [tab, setTab] = useState<CommerceTab>("cart");
  const opener = useRef<HTMLButtonElement | null>(null);
  const panelOpener = useRef<HTMLElement | null>(null);
  const accountButton = useRef<HTMLButtonElement | null>(null);
  const orders = useOrders(token);
  const activeOrders = orders.data?.filter(({ status }) => isActiveOrder(status)) ?? [];
  const allergenList = profile.allergens.map(allergenLabel).join(", ");
  const allergySummary = allergenList ? `No ${allergenList}` : "No allergens set";
  const budget = formatRupees(profile.default_budget);
  useWorkspaceViewport();

  function openProfile(event: MouseEvent<HTMLButtonElement>) {
    opener.current = event.currentTarget;
    setProfileOpen(true);
  }

  useEffect(() => {
    const media = window.matchMedia("(min-width: 64rem)");
    function update() {
      setDesktop(media.matches);
      if (media.matches) setPanelOpen(false);
    }
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const openPanel = useCallback((next: CommerceTab) => {
    setTab(next);
    if (!desktop) {
      panelOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPanelOpen(true);
    }
  }, [desktop]);
  const openCart = useCallback(() => openPanel("cart"), [openPanel]);

  return (
    <div className="genie-workspace">
      <header className="workspace-header">
        <Brand />
        <button className="safety-pill" type="button" aria-haspopup="dialog" onClick={openProfile}
          aria-label={`Active safety profile: ${profile.city}, ${diets[profile.diet]}, ${allergySummary}, ${budget}`}>
          <ShieldCheck size={16} strokeWidth={1.5} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="safety-copy" aria-hidden="true">
            <span className="safety-location">{profile.city} · {diets[profile.diet]}</span>
            <span className="safety-separator">·</span>
            <span className="safety-allergens">{allergySummary}</span>
            <span className="safety-separator">·</span>
            <span className="safety-budget">{budget}</span>
          </span>
          <ChevronDown size={14} className="shrink-0" aria-hidden="true" />
        </button>
        <div className="flex items-center gap-0.5 sm:gap-2">
          {desktop ? (
            <button className="live-orders-button" type="button" onClick={() => openPanel("orders")} aria-label={`Live Orders (${activeOrders.length})`}>
              <Radio size={16} strokeWidth={1.5} className={activeOrders.length ? "text-emerald-800" : "text-muted-foreground"} aria-hidden="true" /> Live orders <span>{activeOrders.length}</span>
            </button>
          ) : (
            <button className="icon-button relative" type="button" aria-label="Open cart and orders"
              aria-haspopup="dialog" aria-description={activeOrders.length ? `${activeOrders.length} active orders` : undefined} onClick={openCart}>
              <ShoppingBag size={19} aria-hidden="true" />
              {activeOrders.length > 0 && <span className="mobile-order-count" aria-hidden="true">{activeOrders.length}</span>}
            </button>
          )}
          <button ref={accountButton} className="icon-button" aria-label="Account and profile" aria-haspopup="dialog" onClick={openProfile}>
            <UserRound size={19} aria-hidden="true" />
          </button>
        </div>
      </header>
      <ChatCanvas profile={profile} token={token} orders={orders} tab={tab} setTab={setTab} desktop={desktop} openProfile={openProfile}
        panelOpen={panelOpen} setPanelOpen={setPanelOpen} openCart={openCart} restorePanelFocus={(event) => {
          event.preventDefault();
          (panelOpener.current?.isConnected ? panelOpener.current : accountButton.current)?.focus();
        }} />
      {activeOrders.map(({ id }) => <OrderFeed key={id} id={id} token={token} />)}
      <Sheet open={profileOpen} onOpenChange={setProfileOpen}>
        {profileOpen && <ProfileSheet profile={profile} close={() => setProfileOpen(false)} onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus();
        }} />}
      </Sheet>
    </div>
  );
}

export default function Home() {
  const { session, restoring, restoreError, retryRestore, signOut } = useAuth();

  if (restoring) return <WorkspaceLoading />;

  if (restoreError) {
    return (
      <main className="mx-auto grid min-h-svh max-w-md content-center gap-5 p-6">
        <Brand />
        <p role="alert" className="form-error">{restoreError}</p>
        <div className="flex flex-wrap gap-2">
          <button className="button-primary" type="button" onClick={retryRestore}>Try again</button>
          <button className="button-secondary" type="button" onClick={signOut}>Back to sign in</button>
        </div>
      </main>
    );
  }
  return session ? <Workspace key={session.token} profile={session.profile} token={session.token} /> : <AuthScreen />;
}
