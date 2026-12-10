// Checks that stored job vectors came from the model the app embeds with now.
// Re-embeds a few stored jobs, one from each slice of the corpus by
// first_seen_at, and prints the cosine similarity with the stored vector:
// ~1.0 means the same model made it. Read-only on the database; spends one
// embedding request.
//
//   pnpm --filter web check:embedding-model            # 6 samples
//   pnpm --filter web check:embedding-model -- --n 12
import postgres from "postgres";
import { jobEmbeddingText } from "@starthunt/core";
import { EMBEDDING_MODEL_ID, embedTexts } from "@/lib/llm";

const nIdx = process.argv.indexOf("--n");
const n = nIdx > 0 ? Number(process.argv[nIdx + 1]) : 6;
const url = process.env.DATABASE_URL_SESSION ?? process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL_SESSION or DATABASE_URL.");
const sql = postgres(url, { prepare: false, max: 1 });

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
}

async function main() {
  const rows = await sql`
    with r as (
      select j.title, j.description, j.location, c.name as company_name, c.team_size,
             j.embedding::text as emb, j.embedding_model, j.first_seen_at,
             ntile(${n}::int) over (order by j.first_seen_at, j.id) as slice
        from jobs j join companies c on c.id = j.company_id
       where j.embedding is not null)
    select distinct on (slice) * from r order by slice, first_seen_at, title`;
  const texts = rows.map((r) =>
    jobEmbeddingText({
      title: r.title,
      companyName: r.company_name,
      location: r.location,
      teamSize: r.team_size,
      description: r.description,
    }),
  );
  const fresh = await embedTexts(texts, "document");
  console.log(`current model: ${EMBEDDING_MODEL_ID}`);
  rows.forEach((r, i) => {
    const c = cosine(JSON.parse(r.emb), fresh[i]);
    console.log(`${r.first_seen_at.toISOString().slice(0, 10)}  stored as ${r.embedding_model ?? "?"}  cosine ${c.toFixed(4)}`);
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
