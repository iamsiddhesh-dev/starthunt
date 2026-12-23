// Cloudflare Workers AI through its OpenAI-compatible endpoint, with two fixes
// for ways it differs from OpenAI. Both were found with the probe on
// 2026-12-10, logging the raw requests:
//
// 1. With no max_tokens, Workers AI stops a reply at 256 tokens. gpt-oss spends
//    those on reasoning and never writes the answer, so every structured call
//    failed with "the model did not return a response" (finish_reason
//    "length"). We send a real ceiling when the caller didn't set one. Only
//    tokens actually written are billed, so a high ceiling costs nothing extra.
// 2. After a tool call the SDK sends the assistant message with
//    `content: null`. Workers AI's input check accepts only a string there and
//    answers 400, so every second step of a tool loop failed. We send "".
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

export const WORKERS_AI_DEFAULT_MAX_TOKENS = 8192;

export function workersAiBaseURL(accountId = process.env.CLOUDFLARE_ACCOUNT_ID): string {
  return `https://api.cloudflare.com/client/v4/accounts/${accountId?.trim()}/ai/v1`;
}

type Body = { max_tokens?: number; max_completion_tokens?: number; messages?: Array<{ role?: string; content?: unknown }> };

/** Rewrites a chat-completions request body so Workers AI accepts it. Exported for tests. */
export function fixWorkersAiBody(body: Body): Body {
  const out: Body = { ...body };
  if (out.max_tokens == null && out.max_completion_tokens == null) {
    out.max_tokens = WORKERS_AI_DEFAULT_MAX_TOKENS;
  }
  if (Array.isArray(out.messages)) {
    out.messages = out.messages.map((m) =>
      m.role === "assistant" && m.content == null ? { ...m, content: "" } : m,
    );
  }
  return out;
}

const workersAiFetch: typeof fetch = async (input, init) => {
  if (init && typeof init.body === "string") {
    try {
      init = { ...init, body: JSON.stringify(fixWorkersAiBody(JSON.parse(init.body))) };
    } catch {
      // Not JSON: send it as it is.
    }
  }
  return fetch(input, init);
};

/**
 * supportsStructuredOutputs is REQUIRED: without it the compat provider
 * downgrades to `response_format: json_object` and only describes the schema
 * in the prompt, which models fail to follow on our real schemas.
 */
export function createWorkersAi(apiKey: string, accountId?: string) {
  return createOpenAICompatible({
    name: "workersai",
    baseURL: workersAiBaseURL(accountId),
    apiKey,
    supportsStructuredOutputs: true,
    // Asks for the token counts at the end of a stream. Without it a streamed
    // reply counts as free.
    includeUsage: true,
    fetch: workersAiFetch,
  });
}
