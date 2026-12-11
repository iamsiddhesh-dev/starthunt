import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { backoff, fetchJson, fetchText, RateLimited } from "../src/sources/http";
import { fetchYcCompanies } from "../src/sources/yc";

beforeAll(() => {
  backoff.baseMs = 1;
});
afterEach(() => vi.unstubAllGlobals());

const limited = () => new Response("slow down", { status: 429 });

describe("fetch with rate limits", () => {
  it("waits and asks again after a 429", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(limited()).mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    expect(await fetchJson("https://api.test/x")).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("never reads a lasting 429 as 'not there'", async () => {
    vi.stubGlobal("fetch", async () => limited());
    await expect(fetchJson("https://api.test/x")).rejects.toThrow(RateLimited);
    expect(await fetchText("https://site.test")).toBeNull();
  });
});

describe("yc list", () => {
  const page = (url: string) => Number(new URL(url).searchParams.get("page"));
  const answer = (broken: number[]) =>
    vi.stubGlobal("fetch", async (url: string) =>
      broken.includes(page(url))
        ? new Response("", { status: 500 })
        : Response.json({ totalPages: 40, companies: [{ name: `c${page(url)}` }] }),
    );

  it("reads every page, and shrugs off one that fails", async () => {
    answer([7]);
    expect(await fetchYcCompanies()).toHaveLength(39);
  });

  it("fails when too much of the list is missing", async () => {
    answer([2, 3, 4]);
    await expect(fetchYcCompanies()).rejects.toThrow("3 of 40 pages");
  });
});
