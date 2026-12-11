// Rows nobody has listed for a week stop being offered.

import { and, eq, lt } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";
import { jobs } from "@starthunt/db/schema";
import { withDbRetry } from "../retry";

// A board is read whole, so a week of silence means the job or the board is
// gone. The feed shows only its newest 500, a few hours' worth, so it can't say a
// job closed; its links can't be checked either, and a week is as long as they
// are worth offering. A month of them would be some 15,000 rows.
export const EXPIRE_AFTER_DAYS = 7;

export async function expireStale(db: AnyDb, now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - EXPIRE_AFTER_DAYS * 86_400_000);
  const rows = await withDbRetry(() =>
    db
      .update(jobs)
      .set({ isActive: false })
      .where(and(eq(jobs.isActive, true), lt(jobs.lastSeenAt, before)))
      .returning({ id: jobs.id }),
  );
  return rows.length;
}
