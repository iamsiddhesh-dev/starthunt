// Who has the daily email on. Only signed-in accounts with an address can.

import { and, eq, isNull } from "drizzle-orm";
import { users } from "@/db/schema";
import { db } from "@/lib/db";

export async function digestState(userId: string): Promise<{ eligible: boolean; enabled: boolean }> {
  const [row] = await db
    .select({ isAnonymous: users.isAnonymous, email: users.email, since: users.digestOptedInAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const eligible = !!row && !row.isAnonymous && !!row.email;
  return { eligible, enabled: eligible && !!row.since };
}

export async function optIn(userId: string): Promise<boolean> {
  if (!(await digestState(userId)).eligible) return false;
  // Turning on what is already on must not move the start of the window.
  await db
    .update(users)
    .set({ digestOptedInAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.digestOptedInAt)));
  return true;
}

export async function optOut(userId: string): Promise<void> {
  // The sent time goes too, so turning it back on does not mail the gap.
  await db.update(users).set({ digestOptedInAt: null, digestSentAt: null }).where(eq(users.id, userId));
}
