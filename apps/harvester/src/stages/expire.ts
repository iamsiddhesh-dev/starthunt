// Rows nobody has listed for a while stop being offered.

import { and, eq, lt, ne, or } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";
import { jobs } from "@starthunt/db/schema";
import { withDbRetry } from "../retry";

const DAY = 86_400_000;

/** A board is read whole, so a week of silence is enough. The feed is not. */
export const EXPIRE_AFTER_DAYS = { board: 7, feed: 30 };

export async function expireStale(db: AnyDb, now: Date = new Date()): Promise<number> {
  const before = (days: number) => new Date(now.getTime() - days * DAY);
  const rows = await withDbRetry(() =>
    db
      .update(jobs)
      .set({ isActive: false })
      .where(
        and(
          eq(jobs.isActive, true),
          or(
            and(ne(jobs.source, "himalayas"), lt(jobs.lastSeenAt, before(EXPIRE_AFTER_DAYS.board))),
            and(eq(jobs.source, "himalayas"), lt(jobs.lastSeenAt, before(EXPIRE_AFTER_DAYS.feed))),
          ),
        ),
      )
      .returning({ id: jobs.id }),
  );
  return rows.length;
}
