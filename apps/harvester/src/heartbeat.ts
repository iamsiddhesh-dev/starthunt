// A heartbeat monitor (Healthchecks.io) alerts when a ping is late, or at once
// when `<url>/fail` is called. Better Stack Uptime uses the same two addresses.

export async function pingHeartbeat(url: string | undefined, ok: boolean): Promise<void> {
  if (!url) return;
  try {
    const target = ok ? url : new URL("fail", url.endsWith("/") ? url : `${url}/`);
    const res = await fetch(target, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) console.error(`  heartbeat answered ${res.status}`);
  } catch (err) {
    console.error("  heartbeat ping failed:", err instanceof Error ? err.message : err);
  }
}
