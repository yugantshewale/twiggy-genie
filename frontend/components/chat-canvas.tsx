"use client";

import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import { DefaultChatTransport, generateId } from "ai";
import {
  ArrowDown, ArrowRight, ArrowUp, Clock3, Flame, Leaf, MapPin, Mic, RotateCcw,
  ShieldCheck, Square, Utensils, Volume2, VolumeX, X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import Markdown from "react-markdown";
import { ApiError, diets, notifyExpiredSession, type Profile } from "@/lib/api";
import { cartReplyText, checkoutPrompt, isChatTool, localMeal, messageText, toolName, toolOutput, type CheckoutData, type GenieMessage } from "@/lib/chat";
import { ChatTool } from "./chat-tool";
import { CartSummary, ChatCards, cartResult, restaurantNames, type ChatCardActions } from "./chat-cards";
import { ChatCardBoundary } from "./chat-card-boundary";
import { SecondConfirmation } from "./checkout-card";
import { CommercePanel, type CommerceTab } from "./commerce-panel";
import { LoadingRows } from "./loading-state";
import { allergenLabel } from "./profile-sheet";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "./ui/sheet";
import { cacheOrder, cartKey, ordersKey, useCart, useOrders } from "./use-commerce";
import { useVoice } from "./use-voice";

const ChatMessage = memo(function ChatMessage({ message, running, checkout, actions }: {
  message: GenieMessage;
  running: boolean;
  checkout?: CheckoutData;
  actions: ChatCardActions;
}) {
  const mine = message.role === "user";
  const tools = message.parts.filter(isChatTool);
  const cartPart = tools.findLast((part) => cartResult(part));
  const hasCheckoutCard = tools.some((part) => part.state === "output-available" &&
    ["preview_order", "place_order"].includes(toolName(part)) && toolOutput(part.output));
  return (
    <article aria-label={mine ? "You" : "Genie"} className={mine ? "chat-turn chat-turn-user" : "chat-turn"}>
      {!mine && <span className="chat-avatar" aria-hidden="true"><Utensils size={16} strokeWidth={1.5} /></span>}
      <div className={mine ? "chat-bubble" : "min-w-0 flex-1"}>
        {!mine && <p className="mb-1 text-xs font-semibold">Genie</p>}
        {message.parts.map((part, index) => {
          if (part.type === "text") return mine
            ? <p className="whitespace-pre-wrap wrap-anywhere" key={index}>{part.text}</p>
            : <div className="chat-prose tabular-nums" key={index}><Markdown skipHtml disallowedElements={["img", "a"]} unwrapDisallowed>
                {cartPart ? cartReplyText(part.text) : part.text}
              </Markdown></div>;
          if (isChatTool(part)) return <div className="min-w-0" key={part.toolCallId}>
            <ChatTool part={part} running={running} />
            <ChatCardBoundary><ChatCards part={part} checkout={checkout} actions={actions} /></ChatCardBoundary>
          </div>;
          return null;
        })}
        {!running && !hasCheckoutCard && cartPart && <ChatCardBoundary><CartSummary cart={cartResult(cartPart)!} actions={actions} /></ChatCardBoundary>}
        {checkout?.stage === "second" && <SecondConfirmation action={checkout} disabled={actions.disabled} onConfirm={actions.onConfirm} />}
      </div>
    </article>
  );
});

export function ChatCanvas({
  profile, token, orders, tab, setTab, desktop, panelOpen, setPanelOpen, openCart, openProfile, restorePanelFocus,
}: {
  profile: Profile;
  token: string;
  orders: ReturnType<typeof useOrders>;
  tab: CommerceTab;
  setTab: (tab: CommerceTab) => void;
  desktop: boolean;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  openCart: () => void;
  openProfile: (event: MouseEvent<HTMLButtonElement>) => void;
  restorePanelFocus: (event: Event) => void;
}) {
  const [draft, setDraft] = useState("");
  const [pendingAllergyReview, setPendingAllergyReview] = useState<string>();
  const [confirmedAllergens, setConfirmedAllergens] = useState<string>();
  const allergyHeading = useRef<HTMLHeadingElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [chatId, setChatId] = useState(generateId);
  const [invalidConfirmation, setInvalidConfirmation] = useState<string>();
  const revokedReceipt = useRef<string | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const viewportPinned = useRef(true);
  const sending = useRef(false);
  const cartWrite = useRef(false);
  const cache = useQueryClient();
  const { query: cart, edit } = useCart(token);
  const cartDishes = useMemo(() => new Set(cart.data?.items.map(({ dish_id }) => dish_id)), [cart.data]);
  const allergens = JSON.stringify([...profile.allergens].sort());
  const voice = useVoice((transcript) => setDraft((draft) => `${draft.trim()} ${transcript}`.trim().slice(0, 4000)));
  const transport = useMemo(() => new DefaultChatTransport<GenieMessage>({
    api: "/api/chat",
    headers: { Authorization: `Bearer ${token}` },
    prepareSendMessagesRequest({ id, messages }) {
      const confirmationId = revokedReceipt.current;
      return { body: { id, messages: confirmationId ? messages.map((message) => ({
        ...message,
        parts: message.parts.filter((part) => part.type !== "data-checkout" || part.data.confirmationId !== confirmationId),
      })) : messages } };
    },
    async fetch(url, options) {
      const response = await fetch(url, options);
      if (!response.ok) {
        if (response.status === 401) notifyExpiredSession(token);
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error ?? "Couldn’t reach Genie. Try again.");
      }
      return response;
    },
  }), [token]);

  const { messages, sendMessage, status, stop, error, clearError } = useChat<GenieMessage>({
    id: chatId,
    transport,
    throttle: 40,
    onData(part) {
      if (part.type !== "data-commerce") return;
      if (part.data.cart) void cache.invalidateQueries({ queryKey: cartKey });
      if (part.data.order) {
        cacheOrder(cache, part.data.order);
      }
      if (part.data.orders || part.data.order) void cache.invalidateQueries({ queryKey: ordersKey });
    },
    onFinish: ({ message, isAbort, isDisconnect, isError }) => {
      if (!isAbort && !isDisconnect && !isError) voice.speak(messageText(message));
      else {
        void cache.invalidateQueries({ queryKey: cartKey });
        void cache.invalidateQueries({ queryKey: ordersKey });
      }
    },
  });
  const busy = status === "streaming" || status === "submitted";
  const locked = busy || edit.isPending || voice.listening;
  const cartLocked = locked || cart.isError;
  const restaurants = useMemo(() => restaurantNames(messages), [messages]);
  const latest = messages.at(-1);
  const receipt = latest?.role === "assistant" ? latest.parts.findLast((part) => part.type === "data-checkout")?.data : undefined;
  const checkout = !busy && receipt?.confirmationId !== invalidConfirmation ? receipt : undefined;

  useEffect(() => {
    if (viewportPinned.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [messages, status, error]);

  useEffect(() => {
    if (pendingAllergyReview) allergyHeading.current?.focus();
  }, [pendingAllergyReview]);

  function checkScroll() {
    const area = scroller.current;
    if (!area) return;
    const nearBottom = area.scrollHeight - area.scrollTop - area.clientHeight < 64;
    viewportPinned.current = nearBottom;
    setAtBottom(nearBottom);
  }

  function scrollToLatest() {
    viewportPinned.current = true;
    const area = scroller.current;
    if (area) area.scrollTop = area.scrollHeight;
    setAtBottom(true);
  }

  const send = useCallback((value: string, allergyConfirmed = false) => {
    const text = value.trim();
    if (!text || locked || sending.current || cartWrite.current || (pendingAllergyReview && !allergyConfirmed)) return false;
    if (!allergyConfirmed && confirmedAllergens !== allergens) {
      setPendingAllergyReview(text);
      return true;
    }
    sending.current = true;
    viewportPinned.current = true;
    setAtBottom(true);
    setDraft("");
    clearError();
    void sendMessage({ text }).finally(() => { sending.current = false; });
    return true;
  }, [allergens, clearError, confirmedAllergens, locked, pendingAllergyReview, sendMessage]);

  function confirmAllergies() {
    if (pendingAllergyReview && send(pendingAllergyReview, true)) {
      setConfirmedAllergens(allergens);
      setPendingAllergyReview(undefined);
    }
  }

  const { mutateAsync } = edit;
  const changeCart = useCallback(async (dishId: string, quantity?: number, replace?: boolean) => {
    if (locked || sending.current || cartWrite.current) throw new Error("Wait for the current action to finish.");
    if (cart.isError) throw new Error("Refresh your cart before editing it again.");
    cartWrite.current = true;
    function invalidatePreview() {
      if (!receipt) return;
      revokedReceipt.current = receipt.confirmationId;
      setInvalidConfirmation(receipt.confirmationId);
    }
    try {
      await mutateAsync(quantity === undefined ? { kind: "add", dishId, replace } : { kind: "set", dishId, quantity });
      invalidatePreview();
    } catch (error) {
      if (error instanceof ApiError && error.code === "cart_write_unconfirmed") invalidatePreview();
      throw error;
    } finally {
      cartWrite.current = false;
    }
  }, [locked, cart.isError, mutateAsync, receipt]);

  const previewCheckout = useCallback(() => {
    if (send(checkoutPrompt)) setPanelOpen(false);
  }, [send, setPanelOpen]);
  const actions = useMemo<ChatCardActions>(() => ({
    token, orders: orders.data, restaurants, disabled: cartLocked, cartDishes,
    onAdd: (id, replace) => changeCart(id, undefined, replace),
    onPreview: previewCheckout, onConfirm: () => { send("Yes, place order"); }, onModify: openCart,
  }), [token, orders.data, restaurants, cartLocked, cartDishes, changeCart, previewCheckout, send, openCart]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send(draft);
  }

  const meal = localMeal();
  const suggestions = [
    { icon: Flame, title: `Something spicy for ${meal}`, prompt: `Find me a spicy ${diets[profile.diet]} option for ${meal} under ₹${profile.default_budget} that arrives within 30 minutes.` },
    { icon: Leaf, title: "Jain-friendly, no nuts", prompt: "Find Jain-friendly food with no peanuts or tree nuts." },
    { icon: Clock3, title: "Quick bites in Hinglish", prompt: "Kuch tasty aur quick suggest karo, mere budget mein." },
    ...(orders.data?.some(({ status }) => status !== "CANCELLED") ? [{ icon: RotateCcw, title: "Reorder your usual?", prompt: "What’s my usual? Check if I can reorder it." }] : []),
  ];
  const panel = <CommercePanel
    tab={tab} setTab={setTab} token={token} cart={cart.data} orders={orders.data} restaurants={restaurants}
    cartLoading={cart.isPending} ordersLoading={orders.isPending} editing={edit.isPending} locked={cartLocked}
    cartError={edit.variables?.kind === "set" ? edit.error?.message ?? cart.error?.message : cart.error?.message}
    ordersError={orders.error?.message}
    onQuantity={(id, quantity) => { void changeCart(id, quantity).catch(() => undefined); }}
    onCheckout={previewCheckout}
    retryCart={() => { edit.reset(); void cart.refetch(); }} retryOrders={() => { void orders.refetch(); }}
  />;

  return (
    <div className="workspace-body">
    <main className="genie-canvas">
      <div className="genie-scroll" ref={scroller} onScroll={checkScroll}>
        {messages.length === 0 && !pendingAllergyReview ? (
          <section className="genie-welcome" aria-labelledby="workspace-title">
            <p className="eyebrow"><MapPin size={16} strokeWidth={1.75} className="text-accent-ink" aria-hidden="true" /> Delivering in {profile.city}</p>
            <h1 id="workspace-title" className="paper-title mt-3 text-[clamp(2.25rem,5vw,4rem)] leading-[1.06]">
              Find your next meal
            </h1>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
              Name a dish or give Genie a few clues. Your diet, allergies and budget are already set.
            </p>
            <h2 className="mt-8 text-sm font-semibold">A few ideas to start</h2>
            <ul className="mt-3 grid max-w-md gap-2">
              {suggestions.map(({ icon: Icon, title, prompt }) => (
                <li key={title}>
                  <button className="genie-suggestion" type="button" disabled={locked} onClick={() => send(prompt)}>
                    <span className="menu-tile-icon"><Icon size={16} strokeWidth={1.75} aria-hidden="true" /></span>
                    <span className="flex-1">{title}</span>
                    <ArrowRight size={16} strokeWidth={1.5} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <div className="genie-conversation" aria-label="Conversation">
            <div className="mb-5 flex items-center justify-between gap-3 border-b border-border pb-2">
              <span className="eyebrow">Conversation</span>
              <button className="button-secondary min-h-9 px-3 text-xs" type="button" disabled={busy || Boolean(pendingAllergyReview)}
                onClick={() => { setChatId(generateId()); setDraft(""); }}>
                <RotateCcw size={14} aria-hidden="true" /> New chat
              </button>
            </div>
            {messages.map((message, index) => (
              <ChatMessage key={message.id} message={message} checkout={message === latest ? checkout : undefined}
                actions={actions} running={busy && index === messages.length - 1} />
            ))}
            {status === "submitted" && <LoadingRows label="Waiting for Genie’s reply…" rows={1} />}
            {error && <p className="form-error mt-4" role="alert">{error.message}</p>}
          </div>
        )}
        {pendingAllergyReview && <div className="genie-conversation">
          <section className="checkout-card" aria-labelledby="allergy-review-title">
            <p className="eyebrow"><ShieldCheck size={16} aria-hidden="true" /> Allergy check</p>
            <h2 ref={allergyHeading} tabIndex={-1} id="allergy-review-title" className="mt-2 text-lg font-semibold">Are these your food allergies?</h2>
            {profile.allergens.length ? (
              <ul className="my-3 flex flex-wrap gap-2">
                {profile.allergens.map((allergen) => <li className="eta-chip capitalize" key={allergen}>{allergenLabel(allergen)}</li>)}
              </ul>
            ) : <p className="mt-2 text-sm text-muted-foreground">You haven’t listed any food allergies.</p>}
            <p className="mt-2 text-sm text-muted-foreground">Add anything that’s missing before Genie continues with your request.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button className="button-primary" type="button" disabled={locked} onClick={confirmAllergies}>
                {profile.allergens.length ? "Yes, that’s right" : "I have no food allergies"}
              </button>
              <button className="button-secondary" type="button" onClick={openProfile}>Edit allergies</button>
              <button className="button-secondary" type="button" onClick={() => {
                setDraft(pendingAllergyReview);
                setPendingAllergyReview(undefined);
              }}>Cancel</button>
            </div>
          </section>
        </div>}
      </div>
      <div className="composer-dock">
        {!atBottom && <button className="jump-button button-secondary" onClick={scrollToLatest} type="button">
          <ArrowDown size={15} aria-hidden="true" /> Latest message
        </button>}
        <form className="genie-composer" onSubmit={submit}>
          <label className="sr-only" htmlFor="genie-input">Message Genie</label>
          <textarea className="genie-input" id="genie-input" placeholder="Ask for a dish"
            rows={1} value={draft} readOnly={Boolean(pendingAllergyReview)} maxLength={4000} enterKeyHint="send" onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send(draft);
              }
            }} />
          <div className="flex items-center gap-1">
            {voice.support.input && <button type="button" className="icon-button voice-button" disabled={busy || Boolean(pendingAllergyReview)}
              aria-label="Dictate message" title={voice.listening ? "Stop dictation" : "Dictate message"}
              aria-pressed={voice.listening} onClick={voice.toggleListening}>
              <Mic size={18} aria-hidden="true" />
            </button>}
            {voice.support.output && <button type="button" className="icon-button voice-button" aria-label="Read Genie’s replies aloud"
              title={voice.speakReplies ? "Mute read-aloud" : "Read replies aloud"} aria-pressed={voice.speakReplies} onClick={() => {
                const reply = messages.findLast(({ role }) => role === "assistant");
                voice.toggleSpeech(!busy && reply ? messageText(reply) : "");
              }}>
              {voice.speakReplies ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}
            </button>}
            {busy
              ? <button className="composer-send" aria-label="Stop response" title="Stop response" type="button" onClick={() => void stop()}><Square size={16} fill="currentColor" /></button>
              : <button className="composer-send" aria-label="Send message" title="Send message" type="submit" disabled={!draft.trim() || locked || Boolean(pendingAllergyReview)}><ArrowUp size={20} strokeWidth={2.4} /></button>}
          </div>
        </form>
        {voice.listening ? (
          <p className="composer-note text-accent-ink" role="status">
            <span className="voice-wave" aria-hidden="true"><i /><i /><i /></span> Listening…
          </p>
        ) : voice.voiceError ? <p className="composer-note text-accent-ink" role="alert">{voice.voiceError}</p> : (
          <p className="composer-note"><ShieldCheck size={16} aria-hidden="true" /> Your food preferences apply to this chat</p>
        )}
      </div>
    </main>
    {desktop && <aside className="commerce-aside" aria-label="Cart and active orders">{panel}</aside>}
    <Sheet open={!desktop && panelOpen} onOpenChange={setPanelOpen}>
      <SheetContent className="commerce-sheet" onCloseAutoFocus={restorePanelFocus}>
        <header className="sheet-header">
          <div>
            <SheetTitle className="text-lg font-semibold">Cart and orders</SheetTitle>
            <SheetDescription className="sr-only">Review your cart, check out, or track orders.</SheetDescription>
          </div>
          <SheetClose className="icon-button" aria-label="Close cart and orders"><X size={20} /></SheetClose>
        </header>
        {panel}
      </SheetContent>
    </Sheet>
    </div>
  );
}
