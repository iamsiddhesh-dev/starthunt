import { describe, expect, it } from "vitest";
import { percentile, summarizeAttempts, summarizeRequests, type Observation } from "../src/measure";

const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms).toISOString();
const request = (durationMs: number, calls: number, failedOver: number, outcome = "ok"): Observation => ({
  type: "SPAN",
  name: "chat turn",
  startTime: at(0),
  endTime: at(durationMs),
  // As strings: what the API may hand back.
  metadata: { durationMs: String(durationMs), calls: String(calls), failedOver: String(failedOver), outcome },
});
const attempt = (ms: number, outcome: string): Observation => ({
  type: "GENERATION",
  name: "rerank",
  startTime: at(0),
  endTime: at(ms),
  metadata: { provider: "groq", outcome },
});

describe("percentile", () => {
  it("takes the nearest rank", () => {
    const values = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(percentile(values, 50)).toBe(10);
    expect(percentile(values, 95)).toBe(19);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 95)).toBeNull();
  });
});

describe("summaries", () => {
  it("counts failover by model call, not by request", () => {
    const [chat] = summarizeRequests([request(1000, 3, 1), request(3000, 1, 0, "error"), attempt(5, "ok")]);
    expect(chat).toMatchObject({
      requests: 2,
      errors: 1,
      requestsWithFailover: 1,
      calls: 4,
      failedOver: 1,
      failoverRate: 0.25,
      p50Ms: 1000,
      p95Ms: 3000,
    });
  });

  it("times only the attempts that answered", () => {
    const [rerank] = summarizeAttempts([attempt(100, "ok"), attempt(9000, "timeout"), attempt(300, "ok")]);
    expect(rerank).toMatchObject({ attempts: 3, ok: 2, failed: { timeout: 1 }, p95Ms: 300, maxMs: 300 });
  });
});
