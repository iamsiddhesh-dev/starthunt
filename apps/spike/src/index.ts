import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { POST as chat } from "../../web/app/api/chat/route";
import { GET as usage } from "../../web/app/api/usage/route";
import { requests, scope, type Ctx, type Env, type RequestScope } from "./context";
import { stubGroq } from "./stub";

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const s = requests.getStore();
  if (!s) return realFetch(input, init);
  const url = new URL(input instanceof Request ? input.url : String(input));
  s.fetches[url.hostname] = (s.fetches[url.hostname] ?? 0) + 1;
  if (s.stub && url.hostname === "api.groq.com") return stubGroq(String(init?.body));
  // A search checks its apply links. A hundred stubbed searches need not ask a
  // job board each time; the request is still counted.
  if (s.stub && init?.method === "HEAD") return new Response(null, { status: 200 });
  return realFetch(input, init);
};

// Does database traffic count toward the 50 subrequests? Run many of each and
// see where it stops.
async function probe(kind: "db" | "fetch", n: number): Promise<Response> {
  let done = 0;
  try {
    for (; done < n; done++) {
      if (kind === "db") await db.execute(sql`select 1`);
      else await fetch(`${scope().env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`);
    }
    return Response.json({ kind, done });
  } catch (err) {
    return Response.json({ kind, done, error: (err as Error).message }, { status: 500 });
  }
}

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === "/api/chat" && req.method === "POST") return chat(req);
  if (url.pathname === "/api/usage") return usage();
  const n = Number(url.searchParams.get("n") ?? 60);
  if (url.pathname === "/probe/db") return probe("db", n);
  if (url.pathname === "/probe/fetch") return probe("fetch", n);
  return new Response("Not found.", { status: 404 });
}

function readCookies(header: string | null): Map<string, string> {
  return new Map(
    (header ?? "")
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part.includes("="))
      .map((part) => {
        const at = part.indexOf("=");
        return [part.slice(0, at), decodeURIComponent(part.slice(at + 1))];
      }),
  );
}

// Once the body is out: run the after() tasks, report the counts, close up.
async function finish(s: RequestScope, run: string, path: string): Promise<void> {
  await Promise.allSettled(s.after.map(async (task) => task()));
  console.log(
    `[spike] ${JSON.stringify({ run, path, fetches: s.fetches, queries: s.queries, errors: s.errors })}`,
  );
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await s.closeDb?.().catch(() => {});
}

export default {
  async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
    // The URL is public and the database is the live one.
    if (!env.SPIKE_TOKEN || req.headers.get("x-spike-token") !== env.SPIKE_TOKEN) {
      return new Response("Not found.", { status: 404 });
    }
    const s: RequestScope = {
      env,
      ctx,
      cookies: readCookies(req.headers.get("cookie")),
      setCookies: [],
      after: [],
      fetches: {},
      queries: 0,
      errors: [],
      stub: req.headers.get("x-spike-stub") === "1",
      langfuse: req.headers.get("x-spike-langfuse") !== "off",
    };
    const run = req.headers.get("x-spike-run") ?? "";
    const path = new URL(req.url).pathname;

    return requests.run(s, async () => {
      const res = await route(req);
      const headers = new Headers(res.headers);
      for (const cookie of s.setCookies) headers.append("Set-Cookie", cookie);

      if (!res.body) {
        ctx.waitUntil(finish(s, run, path));
        return new Response(null, { status: res.status, headers });
      }
      const through = new TransformStream();
      ctx.waitUntil(
        res.body
          .pipeTo(through.writable)
          .catch((err: Error) => void s.errors.push(err.message))
          .then(() => finish(s, run, path)),
      );
      return new Response(through.readable, { status: res.status, headers });
    });
  },
};
