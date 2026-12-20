import { beforeEach, describe, expect, it } from "vitest";
import { companies, jobs } from "@/db/schema";
import { saveJobVectors } from "@/lib/agent/save-embeddings";
import { createTestDb } from "./helpers/db";

const vector = (n: number) => Array.from({ length: 1024 }, () => n);

describe("saveJobVectors", () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  const ids: string[] = [];

  beforeEach(async () => {
    db = await createTestDb();
    const [company] = await db.insert(companies).values({ name: "Acme", source: "test" }).returning();
    const rows = await db
      .insert(jobs)
      .values(
        ["a", "b", "c"].map((externalId) => ({
          companyId: company.id,
          externalId,
          source: "test",
          title: externalId,
          applyUrl: `https://example.com/${externalId}`,
        })),
      )
      .returning();
    ids.splice(0, ids.length, ...rows.map((r) => r.id));
  });

  it("gives each job its own vector and leaves the others alone", async () => {
    await saveJobVectors(db, ids.slice(0, 2), [vector(1), vector(2)]);
    const rows = await db.select().from(jobs);
    const first = new Map(rows.map((r) => [r.externalId, r.embeddingBge?.[0] ?? null]));
    expect(first).toEqual(
      new Map([
        ["a", 1],
        ["b", 2],
        ["c", null],
      ]),
    );
    expect(rows.every((r) => r.embedding === null)).toBe(true);
  });
});
