// The browser's two requests about a thread.

import type { ChatEvent } from "@starthunt/core";
import type { RunningTurn, StoredMessage } from "./thread";

export interface ChatRequest {
  conversationId: string | null;
  message?: string;
  displayText?: string;
  retry?: boolean;
}

/**
 * Send one turn and hand over each event as it arrives. False when the stream
 * stopped without saying how the turn ended, which is a lost connection or a
 * function that died.
 */
export async function streamTurn(request: ChatRequest, onEvent: (event: ChatEvent) => void): Promise<boolean> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!res.ok || !res.body) throw new Error(`/api/chat ${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let ended = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return ended;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line) as ChatEvent;
      if (event.type === "text" || event.type === "error") ended = true;
      onEvent(event);
    }
  }
}

export async function fetchThread(
  conversationId: string,
): Promise<{ messages: StoredMessage[]; running: RunningTurn | null }> {
  const res = await fetch(`/api/conversations/${conversationId}`);
  if (!res.ok) throw new Error(`thread ${res.status}`);
  return res.json();
}
