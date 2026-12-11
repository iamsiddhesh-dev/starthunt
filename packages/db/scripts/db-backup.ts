// Saves the rows a data migration is about to change, as JSON, so they can be
// put back by hand. Read-only on the database.
//
//   pnpm --filter @starthunt/db db:backup -- --out <folder outside the repo>
//
// Writes companies.json (every row) and jobs.json (id, company_id, source,
// posted_at, last_seen_at, is_active, is_remote for every row). It does NOT save
// job descriptions or embeddings: the first come back from the job boards, and a
// harvest never changes the second.
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const outIdx = process.argv.indexOf("--out");
const out = outIdx > 0 ? process.argv[outIdx + 1] : undefined;
if (!out) throw new Error("Pass --out <folder>. Keep it outside the repository.");

const url = process.env.DATABASE_URL_SESSION ?? process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL_SESSION or DATABASE_URL.");
const sql = postgres(url, { prepare: false, max: 1 });

async function main() {
  fs.mkdirSync(out!, { recursive: true });
  const companies = await sql`select * from companies order by id`;
  const jobs = await sql`select id, company_id, source, posted_at, last_seen_at, is_active, is_remote from jobs order by id`;
  fs.writeFileSync(path.join(out!, "companies.json"), JSON.stringify(companies));
  fs.writeFileSync(path.join(out!, "jobs.json"), JSON.stringify(jobs));
  console.log(`saved ${companies.length} companies and ${jobs.length} jobs to ${path.resolve(out!)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
