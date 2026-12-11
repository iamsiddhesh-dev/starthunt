// The Himalayas remote-jobs feed, a supplement to the company boards. It holds
// only the newest postings, so a job missing from it is not proof it closed
// (see expire.ts).

import { isNull } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";
import { companies } from "@starthunt/db/schema";
import { insertCompany, upsertJobs } from "../store";
import { withDbRetry } from "../retry";
import type { HimalayasEntry } from "../sources/himalayas";

export async function harvestHimalayas(
  db: AnyDb,
  entries: HimalayasEntry[],
  now: Date = new Date(),
): Promise<{ seen: number; inserted: number; failed: number }> {
  if (entries.length === 0) throw new Error("the feed returned nothing");

  // These companies have no website, so they are matched by name.
  const rows = await withDbRetry(() =>
    db.select({ id: companies.id, name: companies.name }).from(companies).where(isNull(companies.website)),
  );
  const byName = new Map(rows.map((r) => [r.name, r.id]));

  const stats = { seen: 0, inserted: 0, failed: 0 };
  for (const { company, job } of entries) {
    try {
      let id = byName.get(company.name);
      if (!id) {
        id = await insertCompany(db, company);
        byName.set(company.name, id);
      }
      const { seen, inserted } = await upsertJobs(db, { id, name: company.name }, [job], now, {
        listedLinks: false,
      });
      stats.seen += seen;
      stats.inserted += inserted;
    } catch (err) {
      stats.failed++;
      console.error(`  ${company.name} (feed):`, err instanceof Error ? err.message : err);
    }
  }
  return stats;
}
