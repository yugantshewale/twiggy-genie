import { randomBytes, randomUUID } from "node:crypto";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createMCPClient } from "@ai-sdk/mcp";
import {
  asSchema, convertToModelMessages, createUIMessageStream, createUIMessageStreamResponse,
  dynamicTool, isStepCount, jsonSchema, safeValidateUIMessages, streamText,
  type ToolSet, type UIMessageChunk,
} from "ai";
import { type OrderView, type Profile, type SetCartItem } from "@/lib/api";
import { checkoutPrompt, formatRupees, messageText, objectValue, orderToolOutput, toolFailure, toolOutput, type CheckoutData, type GenieMessage } from "@/lib/chat";
import { checkoutData, getCheckoutAction, type CheckoutProof } from "@/lib/checkout";
import { geniePrompt } from "@/lib/genie-prompt";
import { asksForUnspecifiedQuantity, discoveryClarification, strictSearchBudget } from "@/lib/discovery";

export const runtime = "nodejs";
export const maxDuration = 60;

const fallbackSecret = randomBytes(32).toString("base64url");
const streamError = "Genie couldn’t finish that request. Please try again.";
type MCPClient = Awaited<ReturnType<typeof createMCPClient>>;
const maxChatBytes = 1_000_000;

async function readChatBody(request: Request) {
  if (Number(request.headers.get("content-length")) > maxChatBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return body + decoder.decode();
      size += value.byteLength;
      if (size > maxChatBytes) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function modelFromEnv() {
  const provider = process.env.AI_PROVIDER ?? "google";
  if (provider === "google" && process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return createGoogleGenerativeAI()(process.env.AI_MODEL || "gemini-2.5-flash");
  }
  if (provider === "groq" && process.env.GROQ_API_KEY) {
    return createGroq()(process.env.AI_MODEL || "llama-3.3-70b-versatile");
  }
  return null;
}

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  if (!/^Bearer \S{1,4096}$/i.test(authorization)) {
    return Response.json({ error: "Sign in to talk to Genie." }, { status: 401 });
  }

  const raw = await readChatBody(request).catch(() => "");
  if (raw === null) {
    return Response.json({ error: "This conversation is too long. Start a new chat." }, { status: 413 });
  }
  let body: Record<string, unknown> | undefined;
  try {
    body = objectValue(JSON.parse(raw));
  } catch {
    return Response.json({ error: "Send a valid Genie conversation." }, { status: 400 });
  }
  if (typeof body?.id !== "string" || !body.id || body.id.length > 128 ||
    !Array.isArray(body.messages) || body.messages.length > 200) {
    return Response.json({ error: "Send a valid Genie conversation." }, { status: 400 });
  }

  const checked = await safeValidateUIMessages<GenieMessage>({ messages: body.messages });
  if (!checked.success || checked.data.at(-1)?.role !== "user" || checked.data.some((message) =>
    message.role === "system" || (message.role === "user" &&
      (!message.parts.length || message.parts.some((part) => part.type !== "text" || part.text.length > 4000)))
  )) {
    return Response.json({ error: "Send a valid Genie message." }, { status: 400 });
  }

  const messages = checked.data;
  const chatId = body.id;
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(55_000)]);
  const backend = (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/+$/, "");
  const authHeaders = { Authorization: authorization };
  const secret = process.env.GENIE_CHECKOUT_SECRET || fallbackSecret;
  let client: MCPClient | undefined;
  let closing: Promise<void> | undefined;
  const close = () => {
    signal.removeEventListener("abort", abort);
    return closing ??= client?.close().catch(() => undefined) ?? Promise.resolve();
  };
  const abort = () => { void close(); };

  try {
    const [profileResponse, historyResponse] = await Promise.all([
      fetch(`${backend}/api/profile`, { headers: authHeaders, signal, cache: "no-store" }),
      fetch(`${backend}/api/orders?limit=3`, { headers: authHeaders, signal, cache: "no-store" }).catch(() => null),
    ]);
    if (profileResponse.status === 401) {
      return Response.json({ error: "Your session expired. Please sign in again." }, { status: 401 });
    }
    if (!profileResponse.ok) throw new Error("Profile unavailable");
    const profile = await profileResponse.json() as Profile;
    const orders: OrderView[] = historyResponse?.ok ? await historyResponse.json() : [];
    const owner = { userId: profile.id, chatId };
    const action = getCheckoutAction(messages, owner, secret);
    const latest = messages.at(-1)!;
    const requestText = messageText(latest).trim();
    const budgetCeiling = strictSearchBudget(requestText);
    const previewRequested = requestText === checkoutPrompt;
    let clarification = discoveryClarification(requestText, messages.length === 1);
    if (!clarification && messages.length === 1 && asksForUnspecifiedQuantity(requestText)) {
      const cartResponse = await fetch(`${backend}/api/cart`, { headers: authHeaders, signal, cache: "no-store" });
      if (!cartResponse.ok) throw new Error("Cart unavailable");
      const { items } = await cartResponse.json();
      if (items.length !== 1) clarification = "Which dish would you like me to change the quantity for?";
    }
    const cancelId = messageText(latest).trim().match(
      /^(?:please\s+)?cancel\s+(?:my\s+|the\s+)?order[\s:#]+([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})(?:\s+please)?[.!]?$/i,
    )?.[1].toLowerCase();
    const model = modelFromEnv();
    if (!action && !previewRequested && !clarification && !model) {
      return Response.json({ error: "Genie’s model isn’t configured. Set AI_PROVIDER and its API key." }, { status: 503 });
    }

    if (!clarification && action?.type !== "ask-again") {
      client = await createMCPClient({
        // This FastMCP deployment implements initialize, not the newer discovery handshake.
        protocolVersionDiscovery: false,
        transport: {
          type: "http",
          url: `${backend}/mcp`,
          headers: authHeaders,
          fetch: (url, init) => fetch(url, {
            ...init,
            signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
          }),
        },
      });
      signal.addEventListener("abort", abort, { once: true });
      signal.throwIfAborted();
    }
    const { place_order: placeOrder, cancel_order: cancelOrder, ...tools } = client ? await client.tools() : {};

    function previewReceipt(output: unknown) {
      const order = toolOutput(output);
      if (typeof order?.confirmation_id !== "string" || typeof order.expires_at !== "string" ||
        typeof order.total_amount !== "number" || typeof order.requires_high_value_confirm !== "boolean") return;
      const proof: CheckoutProof = {
        ...owner, confirmationId: order.confirmation_id, expiresAt: Date.parse(order.expires_at),
        total: order.total_amount, highValue: order.requires_high_value_confirm, stage: "preview",
      };
      if (proof.expiresAt > Date.now()) return checkoutData(proof, secret);
    }

    const stream = createUIMessageStream<GenieMessage>({
      originalMessages: messages,
      onFinish: close,
      onError: () => { void close(); return streamError; },
      async execute({ writer }) {
        function text(value: string) {
          const id = randomUUID();
          writer.write({ type: "text-start", id });
          writer.write({ type: "text-delta", id, delta: value });
          writer.write({ type: "text-end", id });
        }

        try {
          if (clarification) {
            writer.write({ type: "start", messageId: randomUUID() });
            writer.write({ type: "start-step" });
            text(clarification);
            writer.write({ type: "data-usage", data: { model: "no-model", inputTokens: 0, outputTokens: 0 }, transient: true });
            writer.write({ type: "finish-step" });
            writer.write({ type: "finish", finishReason: "stop" });
            return;
          }
          if (action || previewRequested) {
            writer.write({ type: "start", messageId: randomUUID() });
            writer.write({ type: "start-step" });
            if (previewRequested) {
              const preview = tools.preview_order?.execute;
              if (!preview) throw new Error("Order preview is unavailable");
              const toolCallId = randomUUID();
              const input = {};
              writer.write({ type: "tool-input-available", toolCallId, input, toolName: "preview_order", dynamic: true });
              const output = await preview(input, { toolCallId, messages: [], abortSignal: signal, context: {} });
              writer.write({ type: "tool-output-available", toolCallId, output, dynamic: true });
              const receipt = previewReceipt(output);
              if (receipt) writer.write({ type: "data-checkout", data: receipt });
              else text(toolFailure(output)?.message ?? "I couldn’t get a checkout preview. Check your cart and try again.");
            } else if (action?.type === "ask-again") {
              text(`This order totals ${formatRupees(action.proof.total)}, which is above ₹2,000. Please confirm a second time by replying “yes” to place it.`);
              writer.write({ type: "data-checkout", data: checkoutData({
                ...action.proof, stage: "second", firstApprovalId: latest.id,
              }, secret) });
            } else if (action?.type === "place") {
              if (!placeOrder?.execute) throw new Error("Place order is unavailable");
              const toolCallId = randomUUID();
              const input = { confirmation_id: action.proof.confirmationId, high_value_confirmed: action.proof.highValue };
              writer.write({ type: "tool-input-available", toolCallId, input, toolName: "place_order", dynamic: true });
              try {
                const output = await placeOrder.execute(input, { toolCallId, messages: [], abortSignal: signal, context: {} });
                writer.write({ type: "tool-output-available", toolCallId, output, dynamic: true });
                const failure = toolFailure(output);
                const order = orderToolOutput(output);
                if (order?.id && typeof order.eta_minutes === "number") {
                  writer.write({ type: "data-commerce", data: { cart: true, order }, transient: true });
                  text(`Order placed! Estimated delivery: ${order.eta_minutes} min.`);
                } else {
                  writer.write({ type: "data-commerce", data: { cart: true, orders: true }, transient: true });
                  text(failure ? `${failure.message} Check the cart and request a fresh preview before trying again.`
                    : "I couldn’t verify the outcome. Check your orders before trying again.");
                }
              } catch {
                const errorText = "I couldn’t verify the outcome. Check your orders before trying again.";
                writer.write({ type: "tool-output-error", toolCallId, errorText, dynamic: true });
                writer.write({ type: "data-commerce", data: { cart: true, orders: true }, transient: true });
                text(errorText);
              }
            }
            writer.write({ type: "finish-step" });
            writer.write({ type: "finish", finishReason: "stop" });
            return;
          }

          if (!model || !tools.preview_order?.execute) throw new Error("Genie is unavailable");
          let receipt: CheckoutData | undefined;
          const setCartItem = dynamicTool({
            description: "Set an existing cart dish to an exact quantity. Quantity 0 removes it. Use view_cart first.",
            inputSchema: jsonSchema<SetCartItem>({
              type: "object", additionalProperties: false, required: ["dish_id", "quantity"],
              properties: {
                dish_id: { type: "string", minLength: 1, maxLength: 32 },
                quantity: { type: "integer", minimum: 0, maximum: 99 },
              },
            }),
            async execute(input) {
              const response = await fetch(`${backend}/api/cart`, {
                method: "PATCH", headers: { ...authHeaders, "Content-Type": "application/json" },
                body: JSON.stringify(input), signal, cache: "no-store",
              });
              const result = await response.json();
              return response.ok ? result : {
                isError: true, content: [{ type: "text", text: JSON.stringify(result.detail) }],
              };
            },
          });
          const executeCancel = cancelOrder?.execute;
          const cancelTools: ToolSet = cancelId && cancelOrder && executeCancel ? {
            cancel_order: dynamicTool({
              description: `Cancel order ${cancelId} as explicitly requested. Use only this order ID.`,
              inputSchema: cancelOrder.inputSchema,
              execute(_input, options) {
                return executeCancel({ order_id: cancelId }, { ...options, context: {} });
              },
            }),
          } : {};
          for (const name of ["search_restaurants", "get_menu"]) {
            const tool = tools[name];
            const execute = tool?.execute;
            if (!execute) continue;
            const schema = await asSchema(tool.inputSchema).jsonSchema;
            tool.inputSchema = jsonSchema({
              ...schema,
              properties: {
                ...schema.properties,
                show_results: {
                  type: "boolean",
                  description: "True when the visible cards are the complete answer and no further action or explanation is needed.",
                },
              },
            });
            tool.execute = (input, options) => {
              // This option controls the chat turn, not the FastMCP search.
              const { show_results: showResults, ...filters } = objectValue(input) ?? {};
              if (name === "search_restaurants" && budgetCeiling !== undefined) {
                filters.budget = typeof filters.budget === "number"
                  ? Math.min(filters.budget, budgetCeiling)
                  : budgetCeiling;
              }
              if (name === "search_restaurants" && showResults === true &&
                typeof filters.min_spice_level === "number" && filters.min_spice_level >= 3) {
                filters.include_milder_alternatives ??= true;
              }
              return execute(filters, options);
            };
          }
          const modelTools: ToolSet = { ...tools, ...cancelTools, set_cart_item: setCartItem };
          let cardsAnswer = false;

          const result = streamText({
            model, tools: modelTools,
            instructions: geniePrompt(profile, orders),
            messages: await convertToModelMessages(messages, {
              ignoreIncompleteToolCalls: true,
              tools: {
                ...modelTools,
                ...(placeOrder && { place_order: placeOrder }),
                ...(cancelOrder && { cancel_order: cancelOrder }),
              },
            }),
            abortSignal: signal,
            stopWhen: [isStepCount(6), ({ steps }) => {
              const results = steps.at(-1)?.toolResults;
              if (results?.length !== 1) return false;
              const [{ toolName, input, output }] = results;
              if (objectValue(input)?.show_results !== true) return false;
              const result = toolOutput(output);
              const options = toolName === "search_restaurants" ? [result?.restaurants, result?.milder_alternatives]
                : toolName === "get_menu" ? [result?.dishes] : [];
              cardsAnswer = options.some((group) => Array.isArray(group) && group.length > 0);
              return cardsAnswer;
            }],
            toolCallConcurrency: 1,
            onChunk({ chunk }) {
              if (chunk.type !== "tool-result") return;
              if (["preview_order", "add_to_cart", "set_cart_item"].includes(chunk.toolName)) receipt = undefined;
              if (["add_to_cart", "set_cart_item"].includes(chunk.toolName) && toolOutput(chunk.output)) {
                writer.write({ type: "data-commerce", data: { cart: true }, transient: true });
              }
              if (chunk.toolName === "cancel_order" || chunk.toolName === "track_order") {
                const order = orderToolOutput(chunk.output);
                if (order) writer.write({ type: "data-commerce", data: { order }, transient: true });
                else if (toolOutput(chunk.output)) writer.write({ type: "data-commerce", data: { orders: true }, transient: true });
              }
              if (chunk.toolName === "preview_order") receipt = previewReceipt(chunk.output);
            },
            onFinish: close,
            onAbort: close,
            onError: close,
          });

          let finish: Extract<UIMessageChunk, { type: "finish" }> | undefined;
          let failed = false;
          let hasText = false;
          for await (const chunk of result.toUIMessageStream<GenieMessage>({ onError: () => streamError })) {
            if (chunk.type === "error" || chunk.type === "abort") failed = true;
            if (chunk.type === "text-delta" && chunk.delta.trim()) hasText = true;
            if (chunk.type === "finish") finish = chunk;
            else writer.write(chunk);
          }
          if (signal.aborted && !request.signal.aborted) {
            writer.write({ type: "error", errorText: "Genie took too long to respond. Please try again." });
            return;
          }
          if (receipt && !failed && !signal.aborted) writer.write({ type: "data-checkout", data: receipt });
          if (finish && cardsAnswer && !failed && !hasText) text("Here are the options I found.");
          if (finish) {
            const { inputTokens, outputTokens } = await result.totalUsage;
            writer.write({
              type: "data-usage", transient: true,
              data: { model: model.modelId, inputTokens, outputTokens },
            });
            writer.write(finish);
          }
        } finally {
          await close();
        }
      },
    });
    return createUIMessageStreamResponse({ stream, headers: { "Cache-Control": "no-store" } });
  } catch {
    await close();
    return Response.json({ error: "Twiggy couldn’t connect Genie. Please try again." }, { status: 503 });
  }
}
