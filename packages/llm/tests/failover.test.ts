// What a chain does when a model hangs, cannot be reached, or has just failed.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { breaker } from "../src/breaker";
import { tryInOrder } from "../src/chain";
import { attemptLimit } from "../src/routes";

beforeEach(() => {
  breaker.reset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const entries = [
  { keyId: "k1", modelId: "big" },
  { keyId: "k1", modelId: "small" },
];
const busy = (seconds: number) =>
  Object.assign(new Error("429"), { statusCode: 429, responseHeaders: { "retry-after": String(seconds) } });

describe("a provider that cannot be reached", () => {
  it("is left for the next model", async () => {
    const answer = await tryInOrder(entries, async ({ modelId }) => {
      if (modelId === "big") throw new Error("Cannot connect to API: getaddrinfo ENOTFOUND api.groq.com");
      return "ok";
    });
    expect(answer).toBe("ok");
  });
});

describe("a provider that hangs", () => {
  it("is left after the attempt's time limit, and its request is cancelled", async () => {
    let cancelled = false;
    const answer = await tryInOrder(
      entries,
      ({ modelId }, signal) =>
        modelId === "big"
          ? new Promise<string>(() => signal?.addEventListener("abort", () => (cancelled = true)))
          : Promise.resolve("ok"),
      undefined,
      20_000,
      { attemptMs: 30 },
    );
    expect(answer).toBe("ok");
    expect(cancelled).toBe(true);
  });

  it("does not outlast the caller's own deadline", async () => {
    const started = Date.now();
    await expect(
      tryInOrder(entries, () => new Promise<string>(() => {}), AbortSignal.timeout(50), 20_000, { attemptMs: 60_000 }),
    ).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("a model that has just failed", () => {
  it("goes to the back of the line for the next call", async () => {
    const calls: string[] = [];
    const call = async ({ modelId }: { modelId: string }) => {
      calls.push(modelId);
      if (modelId === "big") throw busy(600);
      return "ok";
    };
    await tryInOrder(entries, call);
    await tryInOrder(entries, call);
    expect(calls).toEqual(["big", "small", "small"]);
  });

  it("is still tried when nothing else answers", async () => {
    breaker.record("k1", "big", "busy", 600_000);
    const calls: string[] = [];
    const answer = await tryInOrder(entries, async ({ modelId }) => {
      calls.push(modelId);
      if (modelId === "small") throw busy(600);
      return "ok";
    });
    expect(answer).toBe("ok");
    expect(calls).toEqual(["small", "big"]);
  });

  it("is not blamed when the caller's deadline ends the call", async () => {
    for (let i = 0; i < 5; i++) {
      await tryInOrder(entries, () => new Promise<string>(() => {}), AbortSignal.timeout(5), 20_000, {
        attemptMs: 60_000,
      }).catch(() => {});
    }
    expect(breaker.isOpen("k1", "big")).toBe(false);
  });
});

describe("attempt limits", () => {
  it("can differ from one entry to the next", async () => {
    const answer = await tryInOrder(
      entries,
      ({ modelId }) =>
        modelId === "big"
          ? new Promise<string>(() => {})
          : new Promise<string>((done) => setTimeout(() => done("ok"), 60)),
      undefined,
      20_000,
      { attemptMs: (position) => (position === 0 ? 30 : 5_000) },
    );
    expect(answer).toBe("ok");
  });

  it("never cut the backup off before the re-rank stage is out of time", () => {
    expect(attemptLimit("rerank", "workersai")).toBeGreaterThanOrEqual(25_000);
    expect(attemptLimit("rerank", "groq")).toBeLessThan(attemptLimit("rerank", "workersai"));
  });
});
