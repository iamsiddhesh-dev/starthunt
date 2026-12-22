// A circuit breaker: remembers which models just failed, so the next call does
// not start with one of them.
//
// It only ever changes the ORDER (chain.ts puts a distrusted entry last). It
// never removes one, so it cannot be the reason a call fails: when everything
// else has failed, the distrusted entries are still tried.
//
// State is per server instance, in memory. A new instance learns again from one
// failed call; a shared table would cost a database query on every call. See
// docs/adr/0005-llm-router.md.

import type { AttemptOutcome } from "./errors";

/** Failures in a row before a flaky (5xx, network, slow) entry is distrusted. */
export const FAILURES_TO_TRIP = 3;
export const FIRST_COOL_OFF_MS = 30_000;
export const MAX_COOL_OFF_MS = 5 * 60_000;
/** The longest a provider's own "retry in" is believed. */
export const MAX_BUSY_MS = 60 * 60_000;
/** A retired model (404) or an unpaid provider (402) does not fix itself soon. */
export const GONE_MS = 60 * 60_000;
export const BAD_KEY_MS = 10 * 60_000;
/** A test call that never reports back stops blocking others after this. */
const PROBE_MS = 60_000;

interface State {
  openUntil: number;
  /** Whether one call has to test it after the cool-off. */
  needsTest: boolean;
  failures: number;
  trips: number;
  probeUntil: number;
}

export class Breaker {
  private entries = new Map<string, State>();
  /** A refused key is refused for every model. */
  private keys = new Map<string, number>();

  constructor(private now: () => number = Date.now) {}

  /** True when this entry should wait until the others have been tried. */
  isOpen(keyId: string, model: string): boolean {
    const now = this.now();
    if ((this.keys.get(keyId) ?? 0) > now) return true;
    const s = this.entries.get(`${keyId} ${model}`);
    return !!s && (s.openUntil > now || s.probeUntil > now);
  }

  /**
   * Call before trying an entry. The first try after a cool-off is the test. Not
   * after a rate limit: the provider said when it ends, and holding the others
   * back would send parallel calls to a slower model for nothing.
   */
  begin(keyId: string, model: string): void {
    const s = this.entries.get(`${keyId} ${model}`);
    const now = this.now();
    if (s?.needsTest && s.openUntil <= now) s.probeUntil = now + PROBE_MS;
  }

  /** The caller gave up, which says nothing about the entry. */
  release(keyId: string, model: string): void {
    const s = this.entries.get(`${keyId} ${model}`);
    if (s) s.probeUntil = 0;
  }

  record(keyId: string, model: string, outcome: AttemptOutcome, retryAfterMs: number | null = null): void {
    const id = `${keyId} ${model}`;
    // It answered, even if not usefully: a bad request or a reply that does not
    // fit the schema is about this call, not the model's health.
    if (outcome === "ok" || outcome === "bug" || outcome === "schema") {
      this.entries.delete(id);
      return;
    }
    const now = this.now();
    if (outcome === "key") {
      this.keys.set(keyId, now + BAD_KEY_MS);
      return;
    }

    const s = this.entries.get(id) ?? { openUntil: 0, needsTest: false, failures: 0, trips: 0, probeUntil: 0 };
    this.entries.set(id, s);
    s.probeUntil = 0;

    if (outcome === "gone" || outcome === "payment") {
      s.openUntil = now + GONE_MS;
      s.needsTest = true;
    } else if (outcome === "busy" && retryAfterMs !== null) {
      s.openUntil = now + Math.min(retryAfterMs, MAX_BUSY_MS);
      s.needsTest = false;
    } else if (++s.failures >= FAILURES_TO_TRIP) {
      s.openUntil = now + Math.min(FIRST_COOL_OFF_MS * 2 ** s.trips, MAX_COOL_OFF_MS);
      s.trips++;
      s.needsTest = true;
    }
  }

  reset(): void {
    this.entries.clear();
    this.keys.clear();
  }
}

/** The one every call in this process shares. */
export const breaker = new Breaker();
