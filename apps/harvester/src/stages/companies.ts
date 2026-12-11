// Who to harvest: the companies the sources list now, and the ones already known
// to have a board.

import type { AnyDb } from "@starthunt/db";
import { companies } from "@starthunt/db/schema";
import { mapLimit, normalizeWebsite } from "@starthunt/core";
import { insertCompany } from "../store";
import { withDbRetry } from "../retry";
import type { AtsState } from "../ats-cache";
import type { SourceCompany } from "../sources/types";

export type Target = AtsState & { company: SourceCompany };

type Row = typeof companies.$inferSelect;

// Tiny, pre-team companies rarely have a board yet. Accelerator seeds are
// hand-picked.
export function isHarvestCandidate(c: SourceCompany): boolean {
  if (c.source === "curated") return true;
  return (c.teamSize ?? 0) >= 5 && !!c.website;
}

function toTarget(row: Row, company?: SourceCompany): Target {
  return {
    id: row.id,
    atsType: row.atsType,
    atsSlug: row.atsSlug,
    atsStatus: row.atsStatus,
    atsCheckedAt: row.atsCheckedAt,
    company: company ?? {
      name: row.name,
      slug: row.slug,
      website: row.website,
      source: row.source as SourceCompany["source"],
      ycBatch: row.ycBatch,
      teamSize: row.teamSize,
      industries: row.industries ?? [],
      regions: row.regions ?? [],
    },
  };
}

export async function harvestCompanies(
  db: AnyDb,
  sources: { name: string; load: () => Promise<SourceCompany[]> }[],
): Promise<{ targets: Target[]; added: number; sourceErrors: string[] }> {
  const sourceErrors: string[] = [];
  const universe: SourceCompany[] = [];
  for (const source of sources) {
    try {
      const found = await source.load();
      // A source that answers with nothing is broken: none of them can be empty.
      if (found.length === 0) throw new Error("returned no companies");
      console.log(`  ${source.name}: ${found.length}`);
      universe.push(...found);
    } catch (err) {
      sourceErrors.push(`${source.name}: ${err instanceof Error ? err.message : String(err)}`);
      console.error(`  ${source.name} failed:`, err);
    }
  }

  const rows = await withDbRetry(() => db.select().from(companies));
  const byWebsite = new Map(rows.filter((r) => r.website).map((r) => [r.website!, r]));
  const byName = new Map(rows.filter((r) => !r.website).map((r) => [r.name, r]));
  const known = (c: SourceCompany) => {
    const website = normalizeWebsite(c.website);
    return website ? byWebsite.get(website) : byName.get(c.name);
  };

  const targets = new Map<string, Target>();
  const missing: SourceCompany[] = [];
  for (const c of universe) {
    if (!c.name) continue;
    const row = known(c);
    if (!row) missing.push(c);
    else if (isHarvestCandidate(c)) targets.set(row.id, toTarget(row, c));
  }

  let added = 0;
  // Two sources can list one new company; the first of them inserts it.
  const fresh = [...new Map(missing.map((c) => [normalizeWebsite(c.website) ?? c.name, c])).values()];
  await mapLimit(fresh, 8, async (c) => {
    try {
      const id = await insertCompany(db, c);
      added++;
      if (isHarvestCandidate(c)) {
        targets.set(id, { id, atsType: null, atsSlug: null, atsStatus: null, atsCheckedAt: null, company: c });
      }
    } catch (err) {
      console.error(`  could not add ${c.name}:`, err instanceof Error ? err.message : err);
    }
  });

  // A company with a known board is harvested even if no source lists it today.
  for (const row of rows) {
    if (row.atsType && row.atsSlug && !targets.has(row.id)) targets.set(row.id, toTarget(row));
  }

  return { targets: [...targets.values()], added, sourceErrors };
}
