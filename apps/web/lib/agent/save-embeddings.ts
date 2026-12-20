import { sql } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";

/** Writes a batch of bge-m3 job vectors in one statement: the backfill is some
 *  19,000 rows, too many for one round trip each. */
export async function saveJobVectors(db: AnyDb, ids: string[], vectors: number[][]): Promise<void> {
  if (ids.length === 0) return;
  const values = sql.join(
    ids.map((id, i) => sql`(${id}::uuid, ${`[${vectors[i].join(",")}]`}::vector)`),
    sql`, `,
  );
  await db.execute(sql`update jobs set embedding_bge = v.vec from (values ${values}) as v(id, vec) where jobs.id = v.id`);
}
