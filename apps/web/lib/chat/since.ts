// "Since your last visit": what changed for someone while they were away.
// Built from the database alone, so it costs no model call and cannot invent a
// job. The jobs carry no score: nothing has read them against the profile.

import { applyJdGates, resolveMatchOptions, workLabel, type WorkLabel } from "@starthunt/core";
import { desc, eq } from "drizzle-orm";
import { profiles, runs, users } from "@/db/schema";
import { buildMatchProfileFromRow } from "@/lib/agent/build-profile";
import {
  countShortlist,
  shortlistByVector,
  type LocationPref,
  type MatchOptions,
  type TeamSizeBucket,
} from "@/lib/agent/match";
import { getExcludedJobIds, listDueFollowups } from "@/lib/applications";
import { db } from "@/lib/db";
import { hasProfileSource } from "@/lib/profile/merge";

const SHOWN = 3;
// The closest new jobs read before the gates that need the job text.
const READ = 30;
// A search lets the model weigh a senior title against the candidate. Nothing
// reads these jobs, so below this many years they are left out.
const SENIOR_FROM_YEARS = 5;

export interface NewJob {
  jobId: string;
  title: string;
  company: string;
  location: string | null;
  workLabel: WorkLabel | null;
  applyUrl: string | null;
}

export interface SinceLastVisit {
  /** New openings passing the filters of their last search. */
  newJobs: number;
  /** The closest of those to their profile. */
  closest: NewJob[];
  followups: { id: string; title: string; company: string; status: string }[];
}

/**
 * Their last search, narrowed to what was first seen after `since`. Null when
 * they have not searched, or have nothing to be matched against.
 */
export async function lastSearch(userId: string, since: Date) {
  const [[run], [profile]] = await Promise.all([
    db
      .select({ roleFocus: runs.roleFocus, filters: runs.filters })
      .from(runs)
      .where(eq(runs.userId, userId))
      .orderBy(desc(runs.createdAt))
      .limit(1),
    db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1),
  ]);
  if (!run || !profile?.embedding || !hasProfileSource(profile)) return null;

  const seeker = buildMatchProfileFromRow({ ...profile, embedding: profile.embedding });
  const filters = (run.filters ?? {}) as { locationPref?: LocationPref; teamSizeBucket?: TeamSizeBucket };
  const opts: MatchOptions = {
    userId,
    roleFocus: run.roleFocus ?? "any",
    locationPref: filters.locationPref ?? "local",
    teamSizeBucket: filters.teamSizeBucket,
    excludeJobIds: await getExcludedJobIds(userId),
    firstSeenAfter: since,
  };
  return { seeker, opts };
}

async function newSince(userId: string): Promise<Pick<SinceLastVisit, "newJobs" | "closest">> {
  const none = { newJobs: 0, closest: [] };
  const [user] = await db.select({ since: users.previousSeenAt }).from(users).where(eq(users.id, userId)).limit(1);
  // A first visit: nothing to compare with.
  const search = user?.since ? await lastSearch(userId, user.since) : null;
  if (!search) return none;

  const { seeker, opts } = search;
  const { maxYears, dropInternships } = resolveMatchOptions(seeker.yearsExperience, opts);
  const dropSeniorTitles = seeker.yearsExperience < SENIOR_FROM_YEARS;
  const gates = { maxYears, isCurrentStudent: seeker.isCurrentStudent, dropInternships };

  const [count, shortlist] = await Promise.all([
    countShortlist(opts, dropSeniorTitles, seeker.location, gates),
    shortlistByVector(opts, dropSeniorTitles, seeker.location, seeker.embedding, READ, gates),
  ]);
  const { kept } = applyJdGates(shortlist, maxYears, seeker.isCurrentStudent, {
    location: seeker.location,
    languages: seeker.languages ?? [],
    searchPref: opts.locationPref,
  });
  // If none of the closest can be applied to, the count would only mislead.
  if (!kept.length) return none;

  return {
    newJobs: count,
    closest: kept.slice(0, SHOWN).map(({ cand }) => ({
      jobId: cand.jobId,
      title: cand.title,
      company: cand.companyName,
      location: cand.location,
      workLabel: workLabel(cand),
      applyUrl: cand.applyUrl,
    })),
  };
}

export async function sinceLastVisit(userId: string): Promise<SinceLastVisit> {
  const [jobs, due] = await Promise.all([newSince(userId), listDueFollowups(userId)]);
  return {
    ...jobs,
    followups: due.map((a) => ({ id: a.id, title: a.title, company: a.company, status: a.status })),
  };
}
