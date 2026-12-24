// The monitor's route says 503 when the database fails or does not answer.

import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/route";
import { db } from "@/lib/db";

vi.mock("@/lib/db", () => ({ db: { execute: vi.fn() } }));
vi.mock("@/lib/report", () => ({ reportError: vi.fn() }));
vi.spyOn(console, "error").mockImplementation(() => {});

const query = vi.mocked(db.execute) as unknown as ReturnType<typeof vi.fn>;

afterEach(() => {
  vi.useRealTimers();
  query.mockReset();
});

describe("health", () => {
  it("is well when the database answers", async () => {
    query.mockResolvedValue([]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("is down when the query fails", async () => {
    query.mockRejectedValue(new Error("connection refused"));
    expect((await GET()).status).toBe(503);
  });

  it("is down when the database never answers", async () => {
    vi.useFakeTimers();
    query.mockReturnValue(new Promise(() => {}));
    const res = GET();
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await res).status).toBe(503);
  });
});
