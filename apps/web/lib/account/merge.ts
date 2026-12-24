// Folding an anonymous account into a real one.
//
// Only needed for one path: a returning user signs in with Google on a second
// device. linkIdentity() keeps the same auth uid and needs no merge at all —
// that is why it is tried first — but it fails outright when that Google
// identity already belongs to another auth user. The fallback signs them into
// the account they already had, which leaves whatever they did anonymously on
// this device stranded on a different `users` row. This moves it across.
//
// Everything here is ordering-sensitive and runs in one transaction, because a
// half-applied merge is worse than no merge: rows pointing at a user row that
// no longer exists, or two profiles on one account.

import { and, eq, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { applications, conversations, llmCache, profiles, runs, usageCounters, users } from "@/db/schema";
import { saveProfile } from "@/lib/profile/save";
import { reportError } from "@/lib/report";
import { listUserFiles, removeFiles } from "@/lib/storage";

export type MergeResult =
  | { merged: false; reason: "same-user" | "source-missing" | "source-not-anonymous" | "target-missing" }
  | {
      merged: true;
      movedRuns: number;
      movedApplications: number;
      movedConversations: number;
      profileKept: "target" | "source" | "none";
      /** Both had a resume and the guest's was dropped, which the screen says. */
      keptAccountResume: boolean;
      /** The account's profile took something it lacked from the guest's. */
      filled: boolean;
    };

export async function mergeUsers(fromAnonUserId: string, toUserId: string): Promise<MergeResult> {
  // Not a defensive nicety — without this the function would happily re-point
  // every row onto the user it is about to delete, emptying the account it was
  // called to protect.
  if (fromAnonUserId === toUserId) return { merged: false, reason: "same-user" };

  const result = await moveRows(fromAnonUserId, toUserId);
  if (!result.merged) return result;
  await removeLeftFiles(fromAnonUserId, toUserId);
  if (result.filled) {
    try {
      await saveProfile(toUserId, {});
    } catch (err) {
      console.error(`[account] could not rebuild the profile of ${toUserId} after a merge:`, err);
      reportError(err, "profile after merge");
    }
  }
  return result;
}

type Profile = typeof profiles.$inferSelect;

/** The parts of `theirs` that `own` has nothing for. A resume moves whole or not at all. */
function missingFrom(own: Profile, theirs: Profile): Partial<Profile> {
  const { resumePath, resumeFilename, resumeUploadedAt, resumeText, resumeFacts } = theirs;
  return {
    ...(!own.resumeText && resumeText ? { resumePath, resumeFilename, resumeUploadedAt, resumeText, resumeFacts } : {}),
    ...(!own.name && theirs.name ? { name: theirs.name } : {}),
    ...(!own.github && theirs.github ? { github: theirs.github } : {}),
    ...(!own.linkedinText && theirs.linkedinText ? { linkedinText: theirs.linkedinText } : {}),
    ...(!own.portfolioUrl && theirs.portfolioUrl ? { portfolioUrl: theirs.portfolioUrl } : {}),
  };
}

/**
 * The guest's files, but for the resume the account took over. With the guest's
 * row gone nothing else could find them, and "delete my data" would miss them.
 * After the commit, and never throws: the merge itself has succeeded.
 */
async function removeLeftFiles(guestId: string, userId: string): Promise<void> {
  try {
    const [kept] = await db
      .select({ resumePath: profiles.resumePath })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .limit(1);
    const left = (await listUserFiles(guestId)).filter((path) => path !== kept?.resumePath);
    const removed = await removeFiles(left);
    if (removed !== left.length) throw new Error(`Removed ${removed} of ${left.length} files.`);
  } catch (err) {
    console.error(`[account] files left in ${guestId}/ after a merge:`, err);
    reportError(err, "guest files after merge");
  }
}

function moveRows(fromAnonUserId: string, toUserId: string): Promise<MergeResult> {
  return db.transaction(async (tx) => {
    const [source] = await tx
      .select({ id: users.id, isAnonymous: users.isAnonymous })
      .from(users)
      .where(eq(users.id, fromAnonUserId))
      .limit(1);
    if (!source) return { merged: false, reason: "source-missing" as const };

    // Refuse to dissolve an account that has a real identity attached. The
    // caller passes ids that came out of two different sessions; if the wrong
    // one ever lands in the `from` slot this is the only thing standing between
    // a bug and a signed-in user's data being moved onto a stranger's account.
    if (!source.isAnonymous) return { merged: false, reason: "source-not-anonymous" as const };

    const [target] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, toUserId))
      .limit(1);
    if (!target) return { merged: false, reason: "target-missing" as const };

    // Exactly one profile must survive on the target. loadProfileRow() and
    // saveProfile() both select by user_id with limit(1) and no ORDER BY, so
    // two rows would mean the agent reads an arbitrary one per query — greeting
    // someone by the wrong name on one turn and the right one on the next.
    //
    // The target's own profile wins when it has one, per SCALE-PLAN: they are
    // the established account, and their resume facts are the ones they have
    // been searching against.
    const [targetProfile] = await tx.select().from(profiles).where(eq(profiles.userId, toUserId)).limit(1);
    const [sourceProfile] = await tx.select().from(profiles).where(eq(profiles.userId, fromAnonUserId)).limit(1);

    const winner = targetProfile ?? sourceProfile;

    // runs.profile_id is NOT NULL and references profiles.id, so the runs have
    // to be re-pointed at the surviving profile BEFORE the losing one is
    // deleted. Doing it the other way round is a foreign-key violation, which
    // at least fails loudly — but inside a transaction it would roll the whole
    // merge back and the user would just silently keep two accounts.
    const movedRuns = await tx
      .update(runs)
      .set(winner ? { userId: toUserId, profileId: winner.id } : { userId: toUserId })
      .where(eq(runs.userId, fromAnonUserId))
      .returning({ id: runs.id });

    // matches hang off runs.run_id and drafts off matches.match_id, so both
    // follow the runs across without being touched. That two-hop chain is also
    // what the Phase 0 tenancy check joins through, which means those job cards
    // become readable by the target account and stop being readable by the
    // anonymous one — exactly the intent.

    if (winner && winner.id === sourceProfile?.id) {
      await tx.update(profiles).set({ userId: toUserId }).where(eq(profiles.id, winner.id));
    }

    // What the account's profile has nothing of, it takes from the guest's: a
    // resume attached a minute ago must not be lost to a profile holding a name.
    const taken = targetProfile && sourceProfile ? missingFrom(targetProfile, sourceProfile) : {};
    const filled = Object.keys(taken).length > 0;
    // Skills, projects and the vector are built from these. The caller below
    // builds them again, and until then a search makes the vector itself.
    if (filled) await tx.update(profiles).set({ ...taken, embedding: null }).where(eq(profiles.id, targetProfile.id));

    // Anything still on the source. In practice this is the source's profile
    // when the target had one of its own; the app cannot create a second
    // profile per user, but deleting by user_id rather than by a single id
    // means a duplicate that got in some other way cannot survive the merge and
    // reintroduce the ambiguity above. The winner is already off this user by
    // the time this runs, so it is never in scope.
    await tx.delete(profiles).where(eq(profiles.userId, fromAnonUserId));

    const movedApplications = await tx
      .update(applications)
      .set({ userId: toUserId })
      .where(eq(applications.userId, fromAnonUserId))
      .returning({ id: applications.id });

    // Conversations move across whole. `messages` hangs off conversation_id,
    // not user_id, so it follows without being touched — same as matches and
    // drafts following runs above.
    //
    // Unlike profiles, there is no "one must win" rule here: a user may have
    // any number of threads, and both accounts' threads are theirs. The target
    // simply ends up holding both sets. Nothing is merged INTO a thread, so
    // there is no ordering hazard with summary_through either.
    //
    // This is also the step the comment that used to sit here was warning
    // about: conversations.user_id is ON DELETE NO ACTION, so forgetting it
    // would make the delete below fail with a foreign-key violation on the
    // first anonymous user who saved a conversation and then signed in.
    const movedConversations = await tx
      .update(conversations)
      .set({ userId: toUserId })
      .where(eq(conversations.userId, fromAnonUserId))
      .returning({ id: conversations.id });

    // Quota counters (Phase D). Anonymous visitors DO accumulate these — every
    // chat turn calls consume() and the anonymous limit is 10, not 0 — so
    // usage_counters.user_id is a live NO ACTION reference to the row about to
    // be deleted, exactly like conversations above. Forgetting it makes the
    // delete below fail with a foreign-key violation for any anonymous user who
    // sent a single message and then signed in through this path, and
    // app/auth/callback/route.ts deliberately swallows a failed merge so the
    // sign-in still works — so the symptom would be silent: their profile,
    // resume and conversations left stranded on an abandoned row.
    //
    // SUMMED into the target rather than moved or dropped. Moving them cannot
    // work — (user_id, day, action) is the primary key, so a target that acted
    // today already owns that row. Dropping them would make signing in a way to
    // wipe today's usage and start the larger signed-in allowance from zero,
    // which turns the upgrade prompt into a quota reset button. Adding them
    // keeps the day's total honest across the merge.
    const sourceCounters = await tx
      .select({
        day: usageCounters.day,
        action: usageCounters.action,
        count: usageCounters.count,
      })
      .from(usageCounters)
      .where(eq(usageCounters.userId, fromAnonUserId));

    for (const row of sourceCounters) {
      await tx
        .insert(usageCounters)
        .values({ userId: toUserId, day: row.day, action: row.action, count: row.count })
        .onConflictDoUpdate({
          target: [usageCounters.userId, usageCounters.day, usageCounters.action],
          set: { count: sql`${usageCounters.count} + ${row.count}` },
        });
    }
    await tx.delete(usageCounters).where(eq(usageCounters.userId, fromAnonUserId));

    // Cached model answers about this user's resume. Their prompt_hash still
    // carries the anonymous id, so they will not be served to the new account;
    // re-pointing user_id only keeps them findable by "delete my data". There
    // is no foreign key on llm_cache.user_id, so nothing would fail without it.
    await tx.update(llmCache).set({ userId: toUserId }).where(eq(llmCache.userId, fromAnonUserId));

    // user_api_keys is deliberately NOT handled here, and that is not an
    // oversight. app/api/keys/route.ts refuses anonymous accounts outright, so
    // an anonymous row can never own a key and there is nothing to move. If
    // that rule is ever relaxed, this delete is what will catch it — loudly,
    // which is the entire reason these constraints stay NO ACTION.
    await tx.delete(users).where(and(eq(users.id, fromAnonUserId), ne(users.id, toUserId)));

    // The Supabase auth user behind the anonymous session is deliberately left
    // alone: deleting it needs the service-role admin API, and Phase C owns
    // that in lib/account/delete.ts. It is now an auth user with no `users`
    // row, which still counts toward the 50,000 MAU free tier.

    return {
      merged: true as const,
      movedRuns: movedRuns.length,
      movedApplications: movedApplications.length,
      movedConversations: movedConversations.length,
      profileKept: targetProfile ? ("target" as const) : sourceProfile ? ("source" as const) : ("none" as const),
      keptAccountResume: !!targetProfile?.resumeText && !!sourceProfile?.resumeText,
      filled,
    };
  });
}
