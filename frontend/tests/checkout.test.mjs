import assert from "node:assert/strict";
import { test } from "node:test";
import { checkoutData, getCheckoutAction } from "../lib/checkout.ts";

const context = { userId: "user-1", chatId: "chat-1" };
const secret = "test-signing-secret-for-checkout-only";
const now = Date.parse("2026-12-23T15:00:00Z");
const preview = { confirmationId: "preview-1", expiresAt: now + 300000, total: 2350, highValue: true };
const user = (text, id = "reply") => ({ id, role: "user", parts: [{ type: "text", text }] });
const receipt = (stage, data = preview) => ({
  role: "assistant",
  parts: [{ type: "data-checkout", data: checkoutData({ ...context, ...data, stage }, secret) }],
});
const action = (messages, owner = context) => getCheckoutAction(messages, owner, secret, now);

test("requires an explicit reply to an unexpired preview for this account and chat", () => {
  assert.equal(action([user("yes")]), null);
  assert.equal(action([receipt("preview"), user("yes, but remove the naan")]), null);
  assert.equal(action([receipt("preview", { ...preview, expiresAt: now }), user("yes")]), null);
  assert.equal(action([receipt("preview"), user("yes")], { ...context, chatId: "another" }), null);
  assert.equal(action([receipt("preview"), user("yes")], { ...context, userId: "another" }), null);
  assert.equal(action([receipt("preview"), user("no"), { role: "assistant", parts: [] }, user("yes")]), null);
});

test("the first high-value yes requests a second confirmation for the same preview", () => {
  const first = action([receipt("preview"), user("Yes, place order")]);
  assert.equal(first?.type, "ask-again");
  const warning = receipt("second", { ...preview, firstApprovalId: "first-reply" });
  const second = action([receipt("preview"), user("Yes, place order", "first-reply"), warning, user("haan")]);
  assert.equal(second?.type, "place");
  assert.equal(second?.proof.confirmationId, "preview-1");
  assert.equal(action([warning, user("yes")]), null);
  assert.equal(action([receipt("preview"), user("no", "first-reply"), warning, user("yes")]), null);
  assert.equal(action([receipt("preview"), user("yes", "first-reply"), warning, user("yes", "first-reply")]), null);
});

test("a standard preview can be placed after one clear affirmative reply", () => {
  const result = action([receipt("preview", { ...preview, highValue: false, total: 500 }), user("Confirm.")]);
  assert.equal(result?.type, "place");
  assert.equal(result?.proof.highValue, false);
});
