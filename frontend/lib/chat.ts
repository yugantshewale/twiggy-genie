import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { isOrderView, type OrderView } from "./api.ts";

export type CheckoutData = { receipt: string; confirmationId: string; expiresAt: number; stage: "preview" | "second" };
export type CommerceUpdate = { cart?: true; orders?: true; order?: OrderView };
export type GenieMessage = UIMessage<unknown, {
  checkout: CheckoutData;
  commerce: CommerceUpdate;
  usage: { model: string; inputTokens?: number; outputTokens?: number };
}>;
export type ToolPart = Extract<GenieMessage["parts"][number], { toolCallId: string }>;
export const checkoutPrompt = "Please preview my cart for checkout.";

export function messageText(message: GenieMessage) {
  return message.parts.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
}

export function cartReplyText(text: string) {
  return text.split("\n").filter((line) => {
    const plain = line.replace(/^\s*[#*_]+\s*|\s*[*_]+\s*$/g, "").trim();
    return !plain.startsWith("|") &&
      !/^(?:your cart|cart now|cart summary):?$/i.test(plain) &&
      !/^(?:subtotal|delivery(?: fee)?|(?:grand )?total)\s*:/i.test(plain);
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function isChatTool(part: GenieMessage["parts"][number]): part is ToolPart {
  return isToolUIPart(part);
}

export function toolName(part: ToolPart) {
  return getToolName(part);
}

export function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function contentText(output: Record<string, unknown>) {
  if (!Array.isArray(output.content)) return undefined;
  return output.content.flatMap((entry: unknown) => {
    const content = objectValue(entry);
    return content?.type === "text" && typeof content.text === "string" ? [content.text] : [];
  }).join("\n");
}

function jsonObject(text?: string) {
  if (!text) return undefined;
  try {
    return objectValue(JSON.parse(text));
  } catch {
    return undefined;
  }
}

export function toolOutput(value: unknown) {
  const output = objectValue(value);
  if (!output || output.isError === true) return undefined;
  return objectValue(output.structuredContent) ?? jsonObject(contentText(output)) ?? output;
}

export function orderToolOutput(value: unknown) {
  const order = toolOutput(value);
  return isOrderView(order) ? order : undefined;
}

export function toolFailure(value: unknown) {
  const output = objectValue(value);
  if (output?.isError !== true) return undefined;
  const text = contentText(output);
  // FastMCP can wrap the JSON service error in a plain-text prefix.
  const start = text?.indexOf("{") ?? -1;
  const end = text?.lastIndexOf("}") ?? -1;
  const error = start >= 0 ? jsonObject(text?.slice(start, end + 1)) : undefined;
  return {
    code: typeof error?.code === "string" ? error.code : undefined,
    message: typeof error?.message === "string" ? error.message : "Twiggy couldn’t complete this action.",
  };
}

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 0,
});

export const formatRupees = (value: number) => rupees.format(value);

export function localMeal(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23",
  }).format(now));
  if (hour < 11) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 18) return "snacks";
  return "dinner";
}
