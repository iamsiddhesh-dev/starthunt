import { beforeEach, describe, expect, it, vi } from "vitest";

const captureException = vi.fn();
vi.mock("@sentry/nextjs", () => ({ captureException, flush: async () => true }));

const { reportError } = await import("@/lib/report");
const { scrubMessage, sentryOptions } = await import("@/lib/sentry");

describe("reportError", () => {
  beforeEach(() => captureException.mockClear());

  it("sends an unexpected error, tagged with where it happened", () => {
    const err = new Error("cannot read properties of undefined");
    reportError(err, "chat turn");
    expect(captureException).toHaveBeenCalledWith(err, { tags: { where: "chat turn" } });
  });

  it("stays quiet about a full free tier", () => {
    reportError(Object.assign(new Error("slow down"), { statusCode: 429 }), "chat turn");
    reportError(new Error("rate limit reached"), "chat turn");
    expect(captureException).not.toHaveBeenCalled();
  });

  it("still sends a failed query whose values look like a rate limit", () => {
    reportError(new Error("Failed query: select 1\nparams: 429"), "save");
    expect(captureException).toHaveBeenCalledOnce();
  });
});

describe("what leaves for Sentry", () => {
  it("cuts the data a message quotes", () => {
    expect(scrubMessage("Failed query: insert into messages\nparams: my resume")).toBe(
      "Failed query: insert into messages",
    );
    expect(scrubMessage('Type validation failed: Value: {"name":"A"}')).toBe("Type validation failed:");
    expect(scrubMessage("bad key gsk_abcdefghijklmnopqrstuvwx")).toBe("bad key [api key removed]");
    expect(scrubMessage("x".repeat(500))).toHaveLength(300);
  });

  it("scrubs the event and drops console lines", () => {
    const event = { type: undefined, exception: { values: [{ value: "boom\nparams: secret" }] } };
    expect(sentryOptions.beforeSend(event).exception?.values?.[0]?.value).toBe("boom");
    expect(sentryOptions.beforeBreadcrumb({ category: "console" })).toBeNull();
    expect(sentryOptions.beforeBreadcrumb({ category: "navigation" })).not.toBeNull();
  });
});
