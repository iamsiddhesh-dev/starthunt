import { UA } from "@starthunt/core";

// Shared fetch helper. Startup sites are frequently dead or slow, so every
// request MUST time out (probe experience: without this the crawl stalls).

export const REQUEST_TIMEOUT_MS = 9000;

/** A 429 that outlasted every retry. Not the same as "no such board". */
export class RateLimited extends Error {
  constructor(url: string) {
    super(`rate limited: ${new URL(url).hostname}`);
    this.name = "RateLimited";
  }
}

// Waits 1, 2, 4, then 8 times `baseMs`, or what Retry-After asks, up to 30 s.
export const backoff = { baseMs: 1000, retries: 4 };
export const rateLimits = { hit: 0 };

// Returns parsed JSON (or text when json=false). Returns null on any failure —
// non-2xx, timeout, DNS/connection error (Recruitee wrong-slug is a DNS
// failure, not a 404), or malformed body. Callers distinguish "no board" from
// "empty board" by inspecting the parsed value, never by catching here.
// The one exception: `fetchJson` throws RateLimited, because an API that says
// "later" has not said "no board".
export async function fetchJson(url: string): Promise<unknown | null> {
  const res = await request(url, true);
  if (res === "limited") throw new RateLimited(url);
  return res;
}

export async function fetchText(url: string): Promise<string | null> {
  const res = await request(url, false);
  return res === "limited" ? null : (res as string | null);
}

async function request(url: string, asJson: boolean): Promise<unknown | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        headers: UA,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: "follow",
      });
      if (res.status !== 429) {
        if (!res.ok) return null;
        return asJson ? await res.json() : await res.text();
      }
      rateLimits.hit++;
      if (attempt >= backoff.retries) return "limited";
      const asked = Number(res.headers.get("retry-after")) * 1000;
      const wait = asked > 0 ? Math.min(asked, 30_000) : backoff.baseMs * 2 ** attempt;
      await new Promise((r) => setTimeout(r, wait));
    } catch {
      return null;
    }
  }
}

export { mapLimit, UA } from "@starthunt/core";
