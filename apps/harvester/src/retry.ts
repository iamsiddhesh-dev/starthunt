// A DNS blip or a dropped connection should cost a second, not the run.

const TRANSIENT =
  /ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|CONNECTION_CLOSED|CONNECTION_ENDED|CONNECTION_DESTROYED|CONNECT_TIMEOUT/;

/** True for a network or connection failure, including one wrapped by Drizzle. */
export function isTransient(err: unknown): boolean {
  for (let e = err, depth = 0; e && depth < 5; depth++) {
    const { code, message, cause } = e as { code?: unknown; message?: unknown; cause?: unknown };
    if (TRANSIENT.test(`${String(code ?? "")} ${String(message ?? "")}`)) return true;
    e = cause;
  }
  return false;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Runs a database call again after a connection failure. Other errors throw at once. */
export async function withDbRetry<T>(
  fn: () => Promise<T>,
  { attempts = 3, baseMs = 1000, wait = sleep } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts || !isTransient(err)) throw err;
      await wait(baseMs * 2 ** (attempt - 1));
    }
  }
}
