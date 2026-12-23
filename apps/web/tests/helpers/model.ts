// A stand-in chat model that streams, the way the providers do: text in small
// pieces, a tool call in one.

import { MockLanguageModelV4 } from "ai/test";

export type Said = { type: "text"; text: string } | { type: "tool-call"; toolName: string; input: object };

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function parts(said: Said[]): object[] {
  const out = said.flatMap((s, i): object[] => {
    if (s.type === "tool-call") {
      return [{ type: "tool-call", toolCallId: `call-${i}`, toolName: s.toolName, input: JSON.stringify(s.input) }];
    }
    const id = `text-${i}`;
    const pieces = s.text.match(/[\s\S]{1,4}/g) ?? [];
    return [{ type: "text-start", id }, ...pieces.map((delta) => ({ type: "text-delta", id, delta })), { type: "text-end", id }];
  });
  const unified = said.some((s) => s.type === "tool-call") ? "tool-calls" : "stop";
  return [...out, { type: "finish", finishReason: { unified, raw: unified }, usage }];
}

/** `reply` is asked once for every call the model gets. */
export function streamingModel(reply: (call: { tools?: unknown[] }) => Said[]) {
  return new MockLanguageModelV4({
    doStream: async (options) => {
      const queue = parts(reply(options));
      return {
        stream: new ReadableStream({
          pull(controller) {
            const part = queue.shift();
            if (part) controller.enqueue(part as never);
            else controller.close();
          },
        }),
      };
    },
  });
}
