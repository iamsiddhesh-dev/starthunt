// What the circuit breaker saves, per kind of failure.
//
//   pnpm --filter web measure:failover        offline, instant, costs nothing
//
// A DRILL, not a measurement of any provider. The real chain walker and breaker
// run against made-up models on a pretend clock: each try "takes" the time
// below, and 20 calls arrive 5 s apart. Time to answer depends entirely on those
// assumed times; the count of wasted tries does not.

import { AttemptTimeout, attemptLimit, Breaker, tryInOrder } from "@starthunt/llm";

const CALLS = 20;
const GAP_MS = 5_000;
// Assumed: how long each kind of try takes. A refusal took 40 to 100 ms in the
// logs of 22 Dec; a hang lasts as long as we are willing to wait.
const TOOK = { ok: 1_000, busy: 60, server: 500, network: 200, key: 100, hang: attemptLimit("chat", "groq") };

type Fault = Exclude<keyof typeof TOOK, "ok">;
const chain = [
  { keyId: "groq:1", modelId: "big" },
  { keyId: "groq:1", modelId: "small" },
  { keyId: "workersai:1", modelId: "backup" },
];
const SCENARIOS: [name: string, fault: Fault, broken: string[]][] = [
  ["first model rate limited for 10 minutes", "busy", ["big"]],
  ["first model answering 503", "server", ["big"]],
  ["first model hanging", "hang", ["big"]],
  ["Groq unreachable", "network", ["big", "small"]],
  ["Groq refusing the key", "key", ["big", "small"]],
];

function failure(fault: Fault, leftMs: number): Error {
  if (fault === "hang") return new AttemptTimeout("no answer");
  if (fault === "network") return new Error("Cannot connect to API: getaddrinfo ENOTFOUND");
  const status = { busy: 429, server: 503, key: 401 }[fault];
  return Object.assign(new Error(`provider said ${status}`), {
    statusCode: status,
    responseHeaders: fault === "busy" ? { "retry-after": String(Math.ceil(leftMs / 1000)) } : undefined,
  });
}

async function drill(fault: Fault, broken: string[], withBreaker: boolean) {
  let now = 0;
  const breaker = withBreaker ? new Breaker(() => now) : null;
  const times: number[] = [];
  let wasted = 0;
  for (let i = 0; i < CALLS; i++) {
    now = Math.max(now, i * GAP_MS);
    const started = now;
    await tryInOrder(
      chain,
      async ({ modelId }) => {
        const bad = broken.includes(modelId);
        now += bad ? TOOK[fault] : TOOK.ok;
        if (!bad) return modelId;
        wasted++;
        throw failure(fault, 10 * 60_000 - now);
      },
      undefined,
      20_000,
      { breaker },
    );
    times.push(now - started);
  }
  times.sort((a, b) => a - b);
  return { wasted, mean: times.reduce((a, b) => a + b, 0) / CALLS, p95: times[Math.ceil(CALLS * 0.95) - 1] };
}

async function main() {
  const { log } = console;
  console.log = console.warn = console.error = () => {};
  const s = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
  log(`${CALLS} calls, ${GAP_MS / 1000} s apart. off -> on is without and with the breaker.\n`);
  log("scenario                                  wasted tries      mean time          p95 time");
  for (const [name, fault, broken] of SCENARIOS) {
    const off = await drill(fault, broken, false);
    const on = await drill(fault, broken, true);
    log(
      `${name.padEnd(40)} ${`${off.wasted} -> ${on.wasted}`.padStart(13)} ${`${s(off.mean)} -> ${s(on.mean)}`.padStart(17)} ${`${s(off.p95)} -> ${s(on.p95)}`.padStart(17)}`,
    );
  }
  process.exit(0);
}

main().catch((err) => {
  console.info(err);
  process.exit(1);
});
