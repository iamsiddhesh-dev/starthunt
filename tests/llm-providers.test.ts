// Phase 1a: Cerebras (no free plan) and Gemini (trains on free-plan prompts)
// are gone from every chain; Workers AI is the backup only when configured.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

const ENV = ["GROQ_API_KEYS", "GROQ_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_API_TOKENS"];

afterEach(() => {
  for (const k of ENV) vi.unstubAllEnvs();
  vi.resetModules();
});

function setEnv(values: Record<string, string>) {
  for (const k of ENV) vi.stubEnv(k, values[k] ?? "");
}

describe("provider chains", () => {
  it("uses only the two Groq models when Workers AI is not configured", async () => {
    setEnv({ GROQ_API_KEY: "gsk_test_key_aaaaaaaaaaaa" });
    const { chatModelChain } = await import("@/lib/llm");
    expect(chatModelChain().map((c) => c.provider)).toEqual(["groq", "groq"]);
  });

  it("adds Workers AI last, and never a removed provider", async () => {
    setEnv({
      GROQ_API_KEY: "gsk_test_key_aaaaaaaaaaaa",
      CLOUDFLARE_ACCOUNT_ID: "acct",
      CLOUDFLARE_API_TOKEN: "cf_token",
    });
    const { chatModelChain } = await import("@/lib/llm");
    const providers = chatModelChain().map((c) => c.provider);
    expect(providers).toEqual(["groq", "groq", "workersai"]);
    expect(providers).not.toContain("cerebras");
    expect(providers).not.toContain("google");
  });

  it("ignores a Workers AI token without its account id", async () => {
    setEnv({ GROQ_API_KEY: "gsk_test_key_aaaaaaaaaaaa", CLOUDFLARE_API_TOKEN: "cf_token" });
    const { chatModelChain } = await import("@/lib/llm");
    expect(chatModelChain().map((c) => c.provider)).toEqual(["groq", "groq"]);
  });

  it("names the right env vars when nothing is configured", async () => {
    setEnv({});
    const { extractStructured } = await import("@/lib/llm");
    const { z } = await import("zod");
    await expect(
      extractStructured({ task: "rerank", prompt: "x", schema: z.object({}) }),
    ).rejects.toThrow(/GROQ_API_KEYS.*CLOUDFLARE_ACCOUNT_ID/);
  });
});

describe("bring your own key", () => {
  it("accepts only groq", async () => {
    const { isByokProvider } = await import("@/lib/keys/store");
    expect(isByokProvider("groq")).toBe(true);
    expect(isByokProvider("cerebras")).toBe(false);
    expect(isByokProvider("google")).toBe(false);
  });
});
