// What the uptime monitor asks for. It touches the database, because a home page
// that loads proves little: the database once paused for a month while `/` went
// on answering 200. It reads no cookie and creates no visitor, unlike most
// routes here, so it can be called every few minutes.

import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { reportError } from "@/lib/report";

// A paused database can leave a query waiting rather than failing.
const WAIT_MS = 5_000;

const answer = (ok: boolean) =>
  Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });

export async function GET() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`database did not answer in ${WAIT_MS} ms`)), WAIT_MS);
      }),
    ]);
    return answer(true);
  } catch (err) {
    console.error("[health] the database is not answering:", err);
    reportError(err, "health check");
    return answer(false);
  } finally {
    clearTimeout(timer);
  }
}
