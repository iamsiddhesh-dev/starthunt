// Builds the job pool of the ranking eval, once.
//
//   pnpm --filter web eval:freeze            refuses if labels already exist
//   pnpm --filter web eval:freeze -- --force
//
// For every candidate in eval/golden/profiles.json it embeds the profile the
// way production does (one Cohere "query" request each), runs production's SQL
// shortlist with that candidate's filters against the database in .env (reads
// only), and keeps 24 jobs from three sources:
//   12  the closest by vector similarity
//    6  the closest ones located where the candidate can work (reachableRx in
//       profiles.json), that pass the JD gates and the senior-title rule
//    6  sampled: 4 from ranks 13-150, 2 from ranks 151-600
// The last two are there so the eval can see jobs the vector stage ranks too
// low. Vector similarity does not read locations: on 2026-12-11 the 12 closest
// for the candidate in Pune held 1 job in India. The sampling is seeded, but the
// database moves, so a second freeze gives a different pool and the labels no
// longer apply.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { applyJdGates, seniorityDefaults, type Ranked } from "@starthunt/core";
import { shortlistByVector } from "@/lib/agent/match";
import { EMBEDDING_MODEL_ID, embedTexts } from "@/lib/llm";
import { EVAL_DIR, embeddingTextFor, loadProfiles, writeGolden, type Pool } from "../eval/golden";

const TOP = 12;
const REACHABLE = 6;
const SAMPLES = [
  { from: 13, to: 150, n: 4 },
  { from: 151, to: 600, n: 2 },
];
const SENIOR_TITLE = /\b(senior|sr|staff|principal|lead|director|head|vp|architect|distinguished|manager|mgr|iii|iv)\b/i;

// mulberry32: a small seeded generator, so a pool can be explained afterwards.
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sample<T>(items: T[], n: number, random: () => number): T[] {
  const left = [...items];
  const out: T[] = [];
  while (out.length < n && left.length > 0) out.push(...left.splice(Math.floor(random() * left.length), 1));
  return out;
}

async function main() {
  if (existsSync(join(EVAL_DIR, "golden", "labels.json")) && !process.argv.includes("--force")) {
    throw new Error("labels.json exists: a new pool would orphan it. Pass --force to freeze anyway.");
  }
  const profiles = loadProfiles();
  for (const p of profiles) p.embeddingText = embeddingTextFor(p);
  const vectors = await embedTexts(
    profiles.map((p) => p.embeddingText!),
    "query",
  );

  const pools: Pool[] = [];
  for (const [i, p] of profiles.entries()) {
    const years = p.resumeFacts.yearsOfExperience;
    const rows = await shortlistByVector(
      { userId: "script", ...p.search },
      seniorityDefaults(years).dropSeniorTitles,
      p.resumeFacts.location,
      vectors[i],
      600,
    );
    // The same opening is often stored twice (two sources, or one per city).
    // Production shows both today; labelling both would only count it twice.
    const seen = new Set<string>();
    const unique = rows
      .map((r, at) => ({ ...r, rank: at + 1 }))
      .filter((r) => {
        const key = `${r.cand.companyName}|${r.cand.title}`.toLowerCase().replace(/\s+/g, " ");
        return seen.has(key) ? false : (seen.add(key), true);
      });

    const random = rng(20261211 + i);
    const picked: (Ranked & { rank: number })[] = unique.slice(0, TOP);
    const taken = () => new Set(picked.map((r) => r.cand.jobId));
    const reachable = new RegExp(p.reachableRx, "i");
    const { maxYears } = seniorityDefaults(years);
    const near = applyJdGates(
      unique.filter((r) => !taken().has(r.cand.jobId) && reachable.test(r.cand.location ?? "")),
      maxYears,
      p.resumeFacts.isCurrentStudent,
    ).kept.filter((r) => years >= 5 || !SENIOR_TITLE.test(r.cand.title));
    picked.push(...near.slice(0, REACHABLE));
    for (const s of SAMPLES) {
      const used = taken();
      const band = unique.filter((r) => !used.has(r.cand.jobId) && r.rank > TOP && r.rank >= s.from && r.rank <= s.to);
      picked.push(...sample(band, s.n, random));
    }
    // Short of reachable jobs: fill up from the next closest.
    for (const r of unique) {
      if (picked.length >= TOP + REACHABLE + 6) break;
      if (!taken().has(r.cand.jobId)) picked.push(r);
    }
    pools.push({
      profileId: p.id,
      jobs: picked
        .sort((a, b) => a.rank - b.rank)
        .map((r) => ({
          rank: r.rank,
          vectorScores: { [EMBEDDING_MODEL_ID]: Number(r.vectorScore.toFixed(6)) },
          ...r.cand,
        })),
    });
    console.log(`${p.id}: ${rows.length} rows, ${rows.length - unique.length} duplicates, ${near.length} reachable, ${picked.length} picked`);
  }
  writeGolden("profiles.json", profiles);
  writeGolden("pools.json", pools);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
