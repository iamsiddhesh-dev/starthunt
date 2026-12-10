// Arithmetic behind the daily quotas and token budgets. Reading the environment
// and the database stays in the app.

/**
 * An environment value as a non-negative integer. Unset or empty means the
 * fallback; anything else that is not one also means the fallback, and calls
 * `onInvalid` so the caller can log it.
 */
export function nonNegativeIntOr(
  raw: string | undefined,
  fallback: number,
  onInvalid: (raw: string) => void = () => {},
): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    onInvalid(raw);
    return fallback;
  }
  return n;
}

/** Tokens a call took from the shared allowance. */
export function billableTokens(u: { ownKey: boolean; input: number; cached: number; output: number }): number {
  if (u.ownKey) return 0;
  return Math.max(0, u.input - u.cached) + u.output;
}
