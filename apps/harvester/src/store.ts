// Every write the harvester makes to companies and jobs.

import { and, eq, notInArray, sql, type AnyColumn } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";
import { companies, jobs } from "@starthunt/db/schema";
import { dedupeKey, normalizeWebsite, requiredYears, requiresActiveEnrollment, withoutNul } from "@starthunt/core";
import { withDbRetry } from "./retry";
import type { NormalizedJob, SourceCompany } from "./sources/types";

const CHUNK = 100;

/** Inserts a company, or finds the one with the same website (or name, without one). */
export async function insertCompany(db: AnyDb, c: SourceCompany): Promise<string> {
  const website = normalizeWebsite(c.website);
  const values = {
    name: c.name,
    slug: c.slug,
    website,
    source: c.source,
    ycBatch: c.ycBatch,
    teamSize: c.teamSize,
    industries: c.industries,
    regions: c.regions,
  };
  const [inserted] = await withDbRetry(() =>
    db
      .insert(companies)
      .values(values)
      .onConflictDoNothing({ target: companies.website })
      .returning({ id: companies.id }),
  );
  if (inserted) return inserted.id;

  const [existing] = await withDbRetry(() =>
    db.select({ id: companies.id }).from(companies).where(eq(companies.website, website!)).limit(1),
  );
  return existing.id;
}

export async function setAts(
  db: AnyDb,
  companyId: string,
  patch: Partial<typeof companies.$inferInsert>,
): Promise<void> {
  await withDbRetry(() => db.update(companies).set(patch).where(eq(companies.id, companyId)));
}

// Postgres text can't hold a NUL, and one would fail the whole chunk.
const clean = (s: string | null) => (s === null ? null : withoutNul(s));

/** A date from a board, or null when unreadable. A date ahead of now is read as now. */
export function postedAt(d: Date | null, now: Date): Date | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  return d > now ? now : d;
}

function jobRow(companyId: string, companyName: string, j: NormalizedJob, now: Date, listedLinks: boolean) {
  const description = clean(j.description);
  const title = clean(j.title) ?? "";
  return {
    companyId,
    source: j.source,
    externalId: j.externalId,
    title,
    description,
    location: clean(j.location),
    isRemote: j.isRemote,
    employmentType: j.employmentType,
    salaryMin: j.salaryMin,
    salaryMax: j.salaryMax,
    applyUrl: j.applyUrl,
    postedAt: postedAt(j.postedAt, now),
    lastSeenAt: now,
    isActive: true,
    requiredYears: requiredYears(description) ?? 0,
    requiresEnrollment: requiresActiveEnrollment(description),
    dedupeKey: dedupeKey(companyName, title),
    // On the company's own board right now: that is the link check.
    ...(listedLinks ? { linkStatus: "ok", linkCheckedAt: now } : {}),
  };
}

const excluded = (column: { name: string }) => sql.raw(`excluded."${column.name}"`);

// Writing an unchanged description back would store its out-of-line copy again,
// every day, for every job. Handing back the old value keeps the one there is.
const newDescription = sql`case when ${jobs.description} is distinct from excluded."description"
  then excluded."description" else ${jobs.description} end`;

// The vector was made from these three (jobEmbeddingText in packages/core). When
// one changes it describes a job that is no longer there, so it is dropped, and
// embed-jobs, which runs right after the harvest, makes a new one.
const textChanged = sql`(${jobs.title}, ${jobs.location}, ${jobs.description})
  is distinct from (excluded."title", excluded."location", excluded."description")`;
const unlessChanged = (column: AnyColumn) => sql`case when ${textChanged} then null else ${column} end`;

/**
 * Upserts one company's jobs. `listedLinks` marks the apply links as checked,
 * which is true for a company's own board and not for an aggregator's feed.
 */
export async function upsertJobs(
  db: AnyDb,
  company: { id: string; name: string },
  found: NormalizedJob[],
  now: Date,
  { listedLinks }: { listedLinks: boolean },
): Promise<{ seen: number; inserted: number }> {
  // Postgres refuses a statement that would update one row twice.
  const unique = [...new Map(found.map((j) => [`${j.source}|${j.externalId}`, j])).values()];
  let inserted = 0;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const rows = unique.slice(i, i + CHUNK).map((j) => jobRow(company.id, company.name, j, now, listedLinks));
    const written = await withDbRetry(() =>
      db
        .insert(jobs)
        .values(rows)
        .onConflictDoUpdate({
          target: [jobs.source, jobs.externalId],
          set: {
            title: excluded(jobs.title),
            description: newDescription,
            location: excluded(jobs.location),
            isRemote: excluded(jobs.isRemote),
            employmentType: excluded(jobs.employmentType),
            salaryMin: excluded(jobs.salaryMin),
            salaryMax: excluded(jobs.salaryMax),
            applyUrl: excluded(jobs.applyUrl),
            postedAt: excluded(jobs.postedAt),
            lastSeenAt: excluded(jobs.lastSeenAt),
            isActive: excluded(jobs.isActive),
            embedding: unlessChanged(jobs.embedding),
            embeddingModel: unlessChanged(jobs.embeddingModel),
            embeddedAt: unlessChanged(jobs.embeddedAt),
            requiredYears: excluded(jobs.requiredYears),
            requiresEnrollment: excluded(jobs.requiresEnrollment),
            dedupeKey: excluded(jobs.dedupeKey),
            ...(listedLinks
              ? { linkStatus: excluded(jobs.linkStatus), linkCheckedAt: excluded(jobs.linkCheckedAt) }
              : {}),
          },
        })
        // xmax is 0 only on a freshly inserted row.
        .returning({ isNew: sql<boolean>`xmax = 0` }),
    );
    inserted += written.filter((r) => r.isNew).length;
  }
  return { seen: unique.length, inserted };
}

// A job we stored that is no longer on its board has been filled or closed.
export async function closeMissingJobs(
  db: AnyDb,
  companyId: string,
  source: string,
  seenExternalIds: string[],
): Promise<number> {
  const base = and(eq(jobs.companyId, companyId), eq(jobs.source, source), eq(jobs.isActive, true));
  const where = seenExternalIds.length > 0 ? and(base, notInArray(jobs.externalId, seenExternalIds)) : base;
  const closed = await withDbRetry(() =>
    db.update(jobs).set({ isActive: false }).where(where).returning({ id: jobs.id }),
  );
  return closed.length;
}
