import { createHmac, timingSafeEqual } from "node:crypto";
import { messageText, type CheckoutData, type GenieMessage } from "./chat.ts";

type CheckoutContext = { userId: string; chatId: string };
export type CheckoutProof = CheckoutContext & {
  confirmationId: string;
  expiresAt: number;
  total: number;
  highValue: boolean;
  stage: "preview" | "second";
  firstApprovalId?: string;
};

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest();
}

export function signCheckout(proof: CheckoutProof, secret: string) {
  const payload = Buffer.from(JSON.stringify(proof)).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

export function checkoutData(proof: CheckoutProof, secret: string): CheckoutData {
  return {
    receipt: signCheckout(proof, secret),
    confirmationId: proof.confirmationId,
    expiresAt: proof.expiresAt,
    stage: proof.stage,
  };
}

function verifyProof(receipt: unknown, owner: CheckoutContext, secret: string, now: number) {
  if (typeof receipt !== "string" || receipt.length > 2048) return null;
  const [payload, encoded, extra] = receipt.split(".");
  if (!payload || !encoded || extra !== undefined) return null;
  const actual = Buffer.from(encoded, "base64url");
  const expected = signature(payload, secret);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  // Only the server creates signed payloads.
  const proof = JSON.parse(Buffer.from(payload, "base64url").toString()) as CheckoutProof;
  return proof.userId === owner.userId && proof.chatId === owner.chatId && proof.expiresAt > now ? proof : null;
}

const affirmative = /^(?:yes|yes[,\s]+(?:please|place (?:the )?order)|confirm(?: (?:the )?order)?|place (?:the )?order|go ahead|haan|han|ha|हाँ|हां|haan[,\s]+(?:order kar do|kar do)|i confirm)[.!…]*$/iu;

function confirmed(message?: GenieMessage) {
  return message?.role === "user" && affirmative.test(messageText(message).trim());
}

export function getCheckoutAction(messages: GenieMessage[], owner: CheckoutContext, secret: string, now = Date.now()) {
  function proofFrom(message?: GenieMessage) {
    if (message?.role !== "assistant") return null;
    const receipt = message.parts.findLast((part) => part.type === "data-checkout");
    return verifyProof(receipt?.data?.receipt, owner, secret, now);
  }

  const reply = messages.at(-1);
  if (!reply?.id || !confirmed(reply)) return null;
  const proof = proofFrom(messages.at(-2));
  if (!proof) return null;
  if (proof.stage === "preview") {
    return { type: proof.highValue ? "ask-again" : "place", proof } as const;
  }

  const original = proofFrom(messages.at(-4));
  const firstReply = messages.at(-3);
  if (!proof.highValue || !proof.firstApprovalId || reply.id === proof.firstApprovalId ||
    firstReply?.id !== proof.firstApprovalId || !confirmed(firstReply) || original?.stage !== "preview" ||
    original.confirmationId !== proof.confirmationId || !original.highValue) return null;
  return { type: "place", proof } as const;
}
