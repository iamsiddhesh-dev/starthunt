// The migrations are the schema. These tests build databases from them the
// same way production was built, and check the rules every table must keep.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { normalizeWebsite, normalizeWebsiteSql } from "@starthunt/core";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, createTestClient } from "./helpers/db";

type Row = Record<string, unknown>;
const rows = async (pg: PGlite, q: string, params?: unknown[]) => (await pg.query<Row>(q, params)).rows;

describe("migrations from an empty database", () => {
  it("leave RLS on for every table in public", async () => {
    const pg = await createTestClient();
    const tables = await rows(pg, `select tablename, rowsecurity from pg_tables where schemaname = 'public'`);
    expect(tables.length).toBeGreaterThanOrEqual(13);
    // The anon key ships in the browser, and Supabase's REST API serves any
    // table in `public` that has RLS off. A new table without it leaks.
    expect(tables.filter((t) => !t.rowsecurity).map((t) => t.tablename)).toEqual([]);
  });

  it("create the job columns that harvest-time work fills in", async () => {
    const pg = await createTestClient();
    const cols = (
      await rows(pg, `select column_name from information_schema.columns where table_name = 'jobs'`)
    ).map((c) => c.column_name);
    expect(cols).toEqual(
      expect.arrayContaining([
        "embedding_model",
        "embedded_at",
        "required_years",
        "requires_enrollment",
        "link_status",
        "link_checked_at",
      ]),
    );
    expect(cols).not.toContain("raw");
  });

  it("make company websites unique", async () => {
    const pg = await createTestClient();
    await pg.query(`insert into companies (name, source, website) values ('A', 'yc', 'https://a.com')`);
    await expect(
      pg.query(`insert into companies (name, source, website) values ('A again', 'yc', 'https://a.com')`),
    ).rejects.toThrow(/companies_website_unique/);
    // Many companies have no website at all; those must still be allowed.
    await pg.query(`insert into companies (name, source) values ('B', 'curated'), ('C', 'curated')`);
  });
});

describe("data fixes on a database that had production's problems", () => {
  // Apply only the baseline, load rows shaped like production's, then run the rest.
  async function baselineOnly() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrations-"));
    fs.mkdirSync(path.join(dir, "meta"));
    const journal = JSON.parse(fs.readFileSync(path.join(MIGRATIONS_DIR, "meta/_journal.json"), "utf8"));
    const first = journal.entries[0];
    fs.writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries: [first] }));
    fs.copyFileSync(path.join(MIGRATIONS_DIR, `${first.tag}.sql`), path.join(dir, `${first.tag}.sql`));
    const pg = new PGlite({ extensions: { vector } });
    await migrate(drizzle(pg), { migrationsFolder: dir });
    return pg;
  }

  it("fixes 1970 dates, merges companies that share a website, and keeps their jobs", async () => {
    const pg = await baselineOnly();
    const company = async (name: string, website: string | null, ats: string | null = null, yc: string | null = null) =>
      (
        await rows(
          pg,
          `insert into companies (name, source, website, ats_type, yc_batch) values ($1, 'yc', $2, $3, $4) returning id`,
          [name, website, ats, yc],
        )
      )[0].id as string;
    const job = async (companyId: string, externalId: string, source = "lever", postedAt: string | null = null) =>
      pg.query(
        `insert into jobs (company_id, source, external_id, title, posted_at, embedding)
         values ($1, $2, $3, 't', $4, $5)`,
        [companyId, source, externalId, postedAt, `[${Array(1024).fill(0.1).join(",")}]`],
      );

    // Meesho, as stored: two spellings, the curated one has the ATS and jobs.
    const keep = await company("Meesho", "https://meesho.com", "lever");
    const drop = await company("Meesho", "http://www.meesho.com", null, "S16");
    await job(keep, "m1");
    await job(drop, "m2");
    const solo = await company("Solo", "https://Solo.dev/?utm_source=yc");
    // A Himalayas job stored at 1970-01-21: 1784864401 seconds read as ms.
    const himalayasCo = await company("Remote Co", null);
    await job(himalayasCo, "h1", "himalayas", new Date(1784864401).toISOString());

    await migrate(drizzle(pg), { migrationsFolder: MIGRATIONS_DIR });

    const meesho = await rows(pg, `select id, website, yc_batch from companies where name = 'Meesho'`);
    expect(meesho).toEqual([{ id: keep, website: "https://meesho.com", yc_batch: "S16" }]);
    const meeshoJobs = await rows(pg, `select external_id from jobs where company_id = $1 order by 1`, [keep]);
    expect(meeshoJobs.map((j) => j.external_id)).toEqual(["m1", "m2"]);

    const [soloRow] = await rows(pg, `select website from companies where id = $1`, [solo]);
    expect(soloRow.website).toBe("https://solo.dev");

    const [h] = await rows(pg, `select posted_at from jobs where external_id = 'h1'`);
    expect((h.posted_at as Date).toISOString()).toBe(new Date(1784864401 * 1000).toISOString());

    const models = await rows(pg, `select distinct embedding_model from jobs`);
    expect(models).toEqual([{ embedding_model: "cohere/embed-v4.0" }]);
  });
});

describe("website normalizing", () => {
  const cases = [
    "https://meesho.com",
    "http://www.meesho.com",
    "https://conduit.ai/?utm_source=referral&utm_medium=organic",
    "HTTPS://WWW.Example.COM/",
    "  example.com  ",
    "https://www.linkedin.com/company/acme/",
    "https://github.com/acme#readme",
    "www.example.com//",
    "https://",
    "",
    "   ",
  ];

  it("gives the same answer in TypeScript and in the SQL the migration ran", async () => {
    const pg = new PGlite();
    for (const input of cases) {
      const [r] = await rows(pg, `select ${normalizeWebsiteSql("$1::text")} as out`, [input]);
      expect(r.out, JSON.stringify(input)).toBe(normalizeWebsite(input));
    }
  });

  it("is the rule written into the companies migration", () => {
    const file = fs.readdirSync(MIGRATIONS_DIR).find((f) => f.startsWith("0001_"))!;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    // If normalizeWebsite ever changes, the stored rows were cleaned with the
    // old rule: write a new migration that re-normalizes them, then update this.
    expect(sql).toContain(normalizeWebsiteSql("website"));
    expect(sql).toContain(normalizeWebsiteSql('c."website"'));
  });
});
