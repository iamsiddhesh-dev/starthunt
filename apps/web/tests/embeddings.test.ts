import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmbeddingQuotaError, embedBge } from "../lib/llm/embeddings";

const noSleep = async () => {};

const ok = (texts: string[], neurons = "1.5") =>
  new Response(JSON.stringify({ result: { data: texts.map((t) => [Number(t)]) } }), {
    headers: { "cf-ai-neurons": neurons },
  });
const fail = (status: number, message: string) =>
  new Response(JSON.stringify({ errors: [{ message }] }), { status });

type Init = { body: string };
const textsOf = (init: unknown) => (JSON.parse((init as Init).body) as { text: string[] }).text;
const numbers = (n: number) => Array.from({ length: n }, (_, i) => String(i));

describe("embedBge", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "acct");
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "cf_token");
    vi.stubEnv("CLOUDFLARE_API_TOKENS", "");
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends batches of 64, keeps the order and adds up the neurons", async () => {
    fetchMock.mockImplementation(async (_url, init) => ok(textsOf(init)));
    const out = await embedBge(numbers(130));
    expect(fetchMock.mock.calls.map(([, init]) => textsOf(init).length)).toEqual([64, 64, 2]);
    expect(out.vectors.map((v) => v[0])).toEqual(numbers(130).map(Number));
    expect(out.neurons).toBe(4.5);
  });

  it("halves a batch refused as too long", async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      const texts = textsOf(init);
      return texts.length > 2 ? fail(413, "exceeded this model context window limit") : ok(texts);
    });
    const out = await embedBge(numbers(5));
    expect(out.vectors.map((v) => v[0])).toEqual([0, 1, 2, 3, 4]);
  });

  it("stops at once when the day's neurons are used up", async () => {
    fetchMock.mockResolvedValue(fail(429, "you have used up your daily free allocation of 10,000 neurons"));
    await expect(embedBge(["1"], { sleep: noSleep })).rejects.toBeInstanceOf(EmbeddingQuotaError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a passing rate limit", async () => {
    fetchMock.mockResolvedValueOnce(fail(429, "rate limited")).mockResolvedValueOnce(ok(["7"]));
    expect((await embedBge(["7"], { sleep: noSleep })).vectors).toEqual([[7]]);
  });

  it("sends no half characters", async () => {
    fetchMock.mockImplementation(async (_url, init) => ok(textsOf(init)));
    await embedBge(["1 \ud83e", "2 \ud83e\udd84"]);
    expect(textsOf(fetchMock.mock.calls[0][1])).toEqual(["1 \ufffd", "2 \ud83e\udd84"]);
  });

  it("does not accept fewer vectors than texts", async () => {
    fetchMock.mockResolvedValue(ok(["1"]));
    await expect(embedBge(["1", "2"])).rejects.toThrow("1 vectors for 2 texts");
  });
});
