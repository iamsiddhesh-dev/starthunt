// One company must never be able to stop or stall the run.

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Runs `fn` and never throws: an error or a `timeoutMs` overrun is returned. */
export async function isolate<T>(fn: () => Promise<T>, timeoutMs: number): Promise<Outcome<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error };
  } finally {
    clearTimeout(timer);
  }
}
