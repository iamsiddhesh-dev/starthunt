// Checks apply links that no board vouched for in this run: rows of boards that
// did not answer, so a job that closed is hidden before its week is up. Runs
// after expiry, so it never asks about a row that is about to go. The feed's links are left alone: himalayas.app answers 403 to
// every automated request, so asking tells us nothing.

import { and, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";
import { jobs } from "@starthunt/db/schema";
import { mapLimit } from "@starthunt/core";
import { withDbRetry } from "../retry";
import { checkLink, type LinkStatus } from "../soft404";

// A board that answered stamped its rows minutes ago. Anything older than this
// was not vouched for.
const STALE_AFTER = 12 * 3_600_000;

/** At most `perHost` calls to one host at a time. */
export function hostLimiter(perHost: number) {
  const queues = new Map<string, { active: number; waiting: (() => void)[] }>();
  return async <T>(url: string, fn: () => Promise<T>): Promise<T> => {
    const host = URL.canParse(url) ? new URL(url).hostname : "";
    const q = queues.get(host) ?? { active: 0, waiting: [] };
    queues.set(host, q);
    if (q.active >= perHost) await new Promise<void>((resolve) => q.waiting.push(resolve));
    else q.active++;
    try {
      return await fn();
    } finally {
      // The slot passes straight to the next one waiting.
      const next = q.waiting.shift();
      if (next) next();
      else q.active--;
    }
  };
}

export async function sweepLinks(
  db: AnyDb,
  { now = new Date(), limit = 3000, check = checkLink as (url: string) => Promise<LinkStatus> } = {},
): Promise<{ checked: number; dead: number }> {
  const due = await withDbRetry(() =>
    db
      .select({ id: jobs.id, url: jobs.applyUrl })
      .from(jobs)
      .where(
        and(
          eq(jobs.isActive, true),
          ne(jobs.source, "himalayas"),
          isNull(jobs.duplicateOf),
          isNotNull(jobs.applyUrl),
          or(isNull(jobs.linkCheckedAt), lt(jobs.linkCheckedAt, new Date(now.getTime() - STALE_AFTER))),
        ),
      )
      .orderBy(sql`${jobs.linkCheckedAt} asc nulls first`)
      .limit(limit),
  );

  const onHost = hostLimiter(4);
  const results = await mapLimit(due, 16, async (row) => ({
    id: row.id,
    status: await onHost(row.url!, () => check(row.url!)),
  }));

  for (const status of ["ok", "dead", "unknown"] as const) {
    const ids = results.filter((r) => r.status === status).map((r) => r.id);
    for (let i = 0; i < ids.length; i += 500) {
      await withDbRetry(() =>
        db
          .update(jobs)
          .set({ linkStatus: status, linkCheckedAt: now })
          .where(inArray(jobs.id, ids.slice(i, i + 500))),
      );
    }
  }
  return { checked: results.length, dead: results.filter((r) => r.status === "dead").length };
}
