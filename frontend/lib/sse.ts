import { EventSourceParserStream } from "eventsource-parser/stream";
import { ApiError, backendRequest, orderPath, type OrderView } from "./api.ts";

export async function* streamOrder(id: string, token: string, signal?: AbortSignal): AsyncGenerator<OrderView> {
  const response = await backendRequest(`${orderPath(id)}/stream`, {
    token, signal, accept: "text/event-stream",
  });
  const contentType = response.headers.get("content-type")?.split(";")[0].trim();
  if (!response.body || contentType !== "text/event-stream") {
    await response.body?.cancel();
    throw new ApiError(response.status, "Twiggy didn’t return a live order stream.");
  }

  const reader = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
    .getReader();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value.event === "status") yield JSON.parse(value.data) as OrderView;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
