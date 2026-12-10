import { describe, expect, it } from "vitest";
import { fixWorkersAiBody, WORKERS_AI_DEFAULT_MAX_TOKENS } from "../lib/llm/workers-ai";

describe("Workers AI request fixes", () => {
  it("sends a real output ceiling when none was set (its default is 256)", () => {
    expect(fixWorkersAiBody({ messages: [] }).max_tokens).toBe(WORKERS_AI_DEFAULT_MAX_TOKENS);
    expect(fixWorkersAiBody({ max_tokens: 500 }).max_tokens).toBe(500);
  });

  it("turns a null assistant content after a tool call into an empty string", () => {
    const out = fixWorkersAiBody({
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: null },
        { role: "tool", content: "{}" },
      ],
    });
    expect(out.messages?.map((m) => m.content)).toEqual(["hi", "", "{}"]);
  });
});
