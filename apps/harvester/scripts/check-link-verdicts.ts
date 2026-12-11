// Is the link checker right? For a sample of stored jobs per board type, asks the
// board whether it still lists the job, then compares that with what the checker
// says about the apply link. Read-only.
//
//   pnpm --filter harvester check:links

import { sql } from "drizzle-orm";
import { createDb } from "@starthunt/db";
import { checkLink } from "../src/soft404";
import { fetchJobs } from "../src/sources/ats";
import type { AtsType } from "../src/sources/types";

const PER_GROUP = 15;

const db = createDb(process.env.DATABASE_URL!);

type Row = { source: AtsType; external_id: string; apply_url: string; slug: string };

async function main() {
  // Half from rows still offered and half from rows retired, so both verdicts get tested.
  const rows = (await db.execute(sql`
    select source, external_id, apply_url, slug from (
      select j.source, j.external_id, j.apply_url, c.ats_slug slug,
             row_number() over (partition by j.source, j.is_active order by random()) rn
        from jobs j join companies c on c.id = j.company_id
       where j.source <> 'himalayas' and c.ats_type = j.source and j.apply_url is not null) x
     where rn <= ${PER_GROUP}`)) as unknown as Row[];

  const boards = new Map<string, Awaited<ReturnType<typeof fetchJobs>>>();
  const tally = { listed: { ok: 0, dead: 0, unknown: 0 }, unlisted: { ok: 0, dead: 0, unknown: 0 } };
  for (const r of rows) {
    const key = `${r.source}:${r.slug}`;
    if (!boards.has(key)) boards.set(key, await fetchJobs(r.source, r.slug).catch(() => null));
    const board = boards.get(key);
    if (!board) continue;
    const listed = board.find((j) => j.externalId === r.external_id);
    const verdict = await checkLink(listed?.applyUrl ?? r.apply_url);
    tally[listed ? "listed" : "unlisted"][verdict]++;
    if (listed && verdict === "dead") console.log(`listed but read as dead: ${listed.applyUrl}`);
  }

  console.log("                         ok  dead  unknown");
  for (const [name, t] of Object.entries(tally)) {
    console.log(`${name.padEnd(22)} ${String(t.ok).padStart(4)} ${String(t.dead).padStart(5)} ${String(t.unknown).padStart(8)}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
