import { describe, expect, it, vi } from "vitest";
import { atsPlan, notFoundTtlDays } from "../src/ats-cache";
import { isTransient, withDbRetry } from "../src/retry";
import { classifyLink } from "../src/soft404";
import { hostLimiter } from "../src/stages/links";
import { canExpire, runStatus } from "../src/status";

const wrapped = Object.assign(new Error("Failed query"), {
  cause: Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" }),
});

describe("withDbRetry", () => {
  const wait = async () => {};

  it("runs again after a connection failure, also one Drizzle wrapped", async () => {
    const fn = vi.fn().mockRejectedValueOnce(wrapped).mockResolvedValue("done");
    expect(await withDbRetry(fn, { wait })).toBe("done");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("gives up after three tries", async () => {
    const fn = vi.fn().mockRejectedValue(wrapped);
    await expect(withDbRetry(fn, { wait })).rejects.toBe(wrapped);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("throws any other error at once", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("duplicate key"));
    await expect(withDbRetry(fn, { wait })).rejects.toThrow("duplicate key");
    expect(fn).toHaveBeenCalledTimes(1);
    expect(isTransient(null)).toBe(false);
  });
});

describe("atsPlan", () => {
  const now = new Date("2026-12-11T00:00:00Z");
  const state = (atsStatus: string | null, daysAgo: number, slug: string | null = null) => ({
    id: "00000000-0000-0000-0000-000000000000",
    atsType: slug ? "ashby" : null,
    atsSlug: slug,
    atsStatus,
    atsCheckedAt: new Date(now.getTime() - daysAgo * 86_400_000),
  });

  it("reuses a known board, also after a failed fetch", () => {
    expect(atsPlan(state("found", 100, "acme"), now)).toBe("cached");
    expect(atsPlan(state("error", 1, "acme"), now)).toBe("cached");
  });

  it("believes 'no board' for two to four weeks", () => {
    expect(atsPlan(state("not_found", 13), now)).toBe("skip");
    expect(atsPlan(state("not_found", 28), now)).toBe("resolve");
    expect(atsPlan(state(null, 0), now)).toBe("resolve");
    expect(notFoundTtlDays("ff000000")).toBe(14 + (255 % 14));
  });
});

describe("classifyLink", () => {
  const check = (status: number, finalUrl = "https://jobs.lever.co/acme/123", body = "<h1>Engineer</h1>") =>
    classifyLink({ requestedUrl: "https://jobs.lever.co/acme/123", finalUrl, status, body });

  it("reads gone and open", () => {
    expect(check(404)).toBe("dead");
    expect(check(410)).toBe("dead");
    expect(check(200)).toBe("ok");
  });

  it("does not call a blocked or broken page dead", () => {
    for (const status of [403, 429, 500, 503]) expect(check(status)).toBe("unknown");
  });

  it("sees a redirect back to the board", () => {
    expect(check(200, "https://jobs.lever.co/acme")).toBe("dead");
    expect(check(200, "https://boards.greenhouse.io/acme?error=true")).toBe("dead");
    expect(check(200, "https://jobs.lever.co/acme/123/apply")).toBe("ok");
  });

  it("reads a closed notice, but not one inside a script", () => {
    expect(check(200, undefined, "<p>This job is no longer available.</p>")).toBe("dead");
    expect(check(200, undefined, "<script>t('This job is no longer available')</script><p>Apply</p>")).toBe("ok");
  });

  it("stays quick on a page of unclosed tags", () => {
    const start = Date.now();
    check(200, undefined, "<script".repeat(40_000));
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe("runStatus", () => {
  const base = { stageErrors: 0, sourceErrors: 0, failed: 0, attempted: 100 };

  it("is failed for a dead stage or a quarter of companies", () => {
    expect(runStatus(base)).toBe("ok");
    expect(runStatus({ ...base, failed: 25 })).toBe("partial");
    expect(runStatus({ ...base, failed: 26 })).toBe("failed");
    expect(runStatus({ ...base, sourceErrors: 1 })).toBe("partial");
    expect(runStatus({ ...base, stageErrors: 1 })).toBe("failed");
  });
});

describe("canExpire", () => {
  it("is false when no board was read, or too many failed", () => {
    expect(canExpire(0, 0)).toBe(false);
    expect(canExpire(26, 100)).toBe(false);
    expect(canExpire(25, 100)).toBe(true);
  });
});

describe("hostLimiter", () => {
  it("keeps to the limit per host and lets other hosts through", async () => {
    const run = hostLimiter(2);
    let active = 0;
    let peak = 0;
    const task = async () => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    };
    await Promise.all(Array.from({ length: 7 }, () => run("https://a.test/x", task)));
    expect(peak).toBe(2);
  });
});
