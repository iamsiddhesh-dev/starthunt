// What the wording of the profile text does to the ranking. For each golden
// profile it embeds the text frozen with the pool ("before") and the text built
// today ("after"), against the same job texts, and scores the order. It also
// puts other people's names on today's text: how far the score moves with the
// name alone is what a difference has to be bigger than to mean anything.
//
//   pnpm --filter web eval:profile-text
//
// A few Cohere requests and no language model. The order is the vector stage's,
// with and without the gates: the re-rank reads the same jobs either way.

import { jobEmbeddingText } from "@starthunt/core";
import { embeddingTextFor, loadLabels, loadPools, loadProfiles, type Pool } from "../eval/golden";
import { mean, scoreVector } from "../eval/score";
import { embedTexts } from "@/lib/llm";

function cosine(a: number[], b: number[]) {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return dot / Math.sqrt(aa * bb);
}

async function main() {
  const profiles = loadProfiles();
  const pools = loadPools();
  const labels = loadLabels();
  const jobs = [...new Map(pools.flatMap((p) => p.jobs).map((j) => [j.jobId, j])).values()];

  const before = profiles.map((p) => p.embeddingText!);
  const after = profiles.map(embeddingTextFor);
  const variants: [string, string[]][] = [
    ["before", before],
    ["after", after],
    ...["Sam Taylor", "Priya Nair", "Wei Zhang", "Fatima Khan", "John Smith"].map(
      (name): [string, string[]] => [name, after.map((text) => `Name: ${name}\n\n${text}`)],
    ),
  ];
  const queries = await embedTexts(variants.flatMap(([, texts]) => texts), "query");
  const vectors = await embedTexts(jobs.map(jobEmbeddingText));
  const vectorOf = new Map(jobs.map((j, i) => [j.jobId, vectors[i]]));

  for (const [at, [name]] of variants.entries()) {
    const scored: Pool[] = pools.map((pool) => {
      const query = queries[at * profiles.length + profiles.findIndex((p) => p.id === pool.profileId)];
      return {
        ...pool,
        jobs: pool.jobs.map((j) => ({ ...j, vectorScores: { [name]: cosine(query, vectorOf.get(j.jobId)!) } })),
      };
    });
    for (const gates of ["none", "jd+place"] as const) {
      const result = scoreVector(profiles, scored, labels, name, gates);
      const each = result.map((r) => `${r.profileId} ${r.score.precision.toFixed(2)}`).join(", ");
      console.log(
        `${name.padEnd(12)} ${gates.padEnd(8)} precision@10 ${mean(result, "precision").toFixed(3)}  nDCG@10 ${mean(result, "ndcg").toFixed(3)}  (${each})`,
      );
    }
  }
  console.log(`${jobs.length} jobs, ${profiles.length} profiles, ${labels.length} grades`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
