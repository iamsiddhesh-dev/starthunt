// The daily email, for everyone who turned it on. The sending itself is passed
// in, so tests and the dry run use this same code.

import { resolveMatchOptions } from "@starthunt/core";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { users } from "@/db/schema";
import { countShortlist, runMatch } from "@/lib/agent/match";
import { listDueFollowups } from "@/lib/applications";
import { lastSearch } from "@/lib/chat/since";
import { db } from "@/lib/db";
import { renderDigest, type DigestEmail, type DigestJob } from "./email";
import { unsubscribeUrl } from "./token";

// Searches a run may spend model tokens on. The keys are the live site's too.
export const MAX_SEARCHES = 15;
const SHOWN = 5;
// One re-rank batch.
const READ = 8;

export interface Outgoing extends DigestEmail {
  to: string;
  unsubscribeUrl: string;
}

export interface DigestResult {
  sent: number;
  /** Nothing new and nothing due, or left for the next run. */
  skipped: number;
  failed: number;
}

type Recipient = { id: string; email: string; since: Date; sentAt: Date | null };

/** Longest waiting first. */
async function recipients(only?: string): Promise<Recipient[]> {
  const rows = await db
    .select({ id: users.id, email: users.email, since: users.digestOptedInAt, sentAt: users.digestSentAt })
    .from(users)
    .where(
      and(
        isNotNull(users.digestOptedInAt),
        isNotNull(users.email),
        eq(users.isAnonymous, false),
        only ? eq(users.email, only) : undefined,
      ),
    )
    .orderBy(sql`coalesce(${users.digestSentAt}, ${users.digestOptedInAt})`);
  return rows as Recipient[];
}

/** Their new matches, and whether finding them used a search. Empty costs none. */
async function newJobs(user: Recipient, maySearch: boolean): Promise<{ jobs: DigestJob[]; searched: boolean } | null> {
  const search = await lastSearch(user.id, user.sentAt ?? user.since);
  if (!search) return { jobs: [], searched: false };

  const { seeker, opts } = search;
  const { maxYears, dropSeniorTitles, dropInternships } = resolveMatchOptions(seeker.yearsExperience, opts);
  const gates = { maxYears, isCurrentStudent: seeker.isCurrentStudent, dropInternships };
  if (!(await countShortlist(opts, dropSeniorTitles, seeker.location, gates))) return { jobs: [], searched: false };
  if (!maySearch) return null;

  const matches = await runMatch(seeker, { ...opts, vectorTopK: READ });
  return {
    searched: true,
    jobs: matches.slice(0, SHOWN).map((m) => ({
      title: m.title,
      company: m.company,
      location: m.location,
      applyUrl: m.applyUrl,
      score: m.score,
      // Not the rationale: it is written about "the candidate", who is the reader here.
      why: m.leadProof ? `Lead with: ${m.leadProof}` : "",
    })),
  };
}

export async function runDigest(options: {
  send: (mail: Outgoing) => Promise<void>;
  siteUrl: string;
  secret: string;
  only?: string;
  /** False for a dry run, which must not move anyone's window. */
  record?: boolean;
  maxSearches?: number;
  log?: (message: string) => void;
}): Promise<DigestResult> {
  const { send, siteUrl, secret, only, record = true, maxSearches = MAX_SEARCHES, log = () => {} } = options;
  const result: DigestResult = { sent: 0, skipped: 0, failed: 0 };
  let searches = 0;

  for (const user of await recipients(only)) {
    // Taken before the search, so a job seen while it runs is in the next one.
    const startedAt = new Date();
    try {
      const found = await newJobs(user, searches < maxSearches);
      if (!found) {
        result.skipped++;
        continue;
      }
      if (found.searched) searches++;

      // Only what fell due since the last email, or it would repeat every day.
      const followups = (await listDueFollowups(user.id)).filter(
        (f) => !user.sentAt || f.nextFollowupAt! > user.sentAt,
      );
      if (!found.jobs.length && !followups.length) {
        // They were read and none was good enough. Without this the same jobs
        // would be read again every day until something else was sent.
        if (found.searched && record) await db.update(users).set({ digestSentAt: startedAt }).where(eq(users.id, user.id));
        result.skipped++;
        continue;
      }

      const link = unsubscribeUrl(siteUrl, user.id, secret);
      const email = renderDigest({ jobs: found.jobs, followups, siteUrl, unsubscribeUrl: link });
      await send({ ...email, to: user.email, unsubscribeUrl: link });
      if (record) await db.update(users).set({ digestSentAt: startedAt }).where(eq(users.id, user.id));
      result.sent++;
    } catch (err) {
      // By id: addresses stay out of the workflow log.
      log(`digest for ${user.id} failed: ${err instanceof Error ? err.message.slice(0, 200) : err}`);
      result.failed++;
    }
  }
  return result;
}
