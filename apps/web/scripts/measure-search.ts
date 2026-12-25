// What the harvester's columns save a search, over the 4 golden profiles.
// Read-only on the database; one embedding request, no re-rank.
//
//   pnpm --filter web measure:search
//
// "before" is the shortlist without the SQL gates, with every apply link checked
// live. "now" is what a search runs.
//
// Then what the shortlist query costs: its time (from where this runs, so the
// trip to the database is in it) and the size of what comes back, against what
// whole rows with their vectors would weigh, up to 1,500 of them.

import { sql } from "drizzle-orm";
import { applyJdGates, resolveMatchOptions, type Ranked } from "@starthunt/core";
import { embeddingTextFor, loadProfiles, matchProfileFor } from "../eval/golden";
import { countShortlist, shortlistByVector, type MatchOptions } from "@/lib/agent/match";
import { db } from "@/lib/db";
import { embedTexts } from "@/lib/llm";

const TRIES = 5;
const WHOLE_ROWS = 1500;

/** Middle time of a few tries, in ms, and what the last one gave. */
async function time<T>(run: () => Promise<T>): Promise<{ ms: number; result: T }> {
  const taken: number[] = [];
  let result!: T;
  for (let i = 0; i < TRIES; i++) {
    const start = performance.now();
    result = await run();
    taken.push(performance.now() - start);
  }
  return { ms: taken.sort((a, b) => a - b)[Math.floor(TRIES / 2)], result };
}

async function cost(profiles: ReturnType<typeof loadProfiles>, vectors: number[][]) {
  // As text, which is how both leave the database. A sample: reading every
  // vector to weigh it would be the waste this measures.
  const [row] = await db.execute<{ bytes: number }>(sql`
    select avg(octet_length(coalesce(description, '')) + octet_length(embedding::text))::float as bytes
      from (select description, embedding from jobs where is_active and embedding is not null order by id limit 200) j`);
  const trip = await time(() => db.execute(sql`select 1`));
  console.log(`\na whole row: ${(row.bytes / 1024).toFixed(1)} KB (200 sampled). An empty query: ${trip.ms.toFixed(0)} ms.`);
  console.log("profile             jobs that match   ms   MB now   MB as whole rows");
  for (const [i, p] of profiles.entries()) {
    const profile = matchProfileFor(p);
    const opts: MatchOptions = { userId: "script", ...p.search };
    const { window, maxYears, dropSeniorTitles } = resolveMatchOptions(profile.yearsExperience, opts);
    const gates = { maxYears, isCurrentStudent: profile.isCurrentStudent };
    const matching = await countShortlist(opts, dropSeniorTitles, profile.location, gates);
    const { ms, result } = await time(() => shortlistByVector(opts, dropSeniorTitles, profile.location, vectors[i], window, gates));
    const mb = Buffer.byteLength(JSON.stringify(result)) / 1024 ** 2;
    const whole = (Math.min(matching, WHOLE_ROWS) * row.bytes) / 1024 ** 2;
    console.log(`${p.id.padEnd(18)} ${String(matching).padStart(16)} ${ms.toFixed(0).padStart(4)} ${mb.toFixed(2).padStart(8)} ${whole.toFixed(1).padStart(18)}`);
  }
}

async function main() {
  const profiles = loadProfiles();
  const vectors = await embedTexts(profiles.map(embeddingTextFor), "query");

  console.log("profile             window  passed gates: before  now   second query: before  now   live link checks in the top 24: before  now");
  for (const [i, p] of profiles.entries()) {
    const profile = matchProfileFor(p);
    const opts: MatchOptions = { userId: "script", ...p.search };
    const { window, topK, maxYears, dropSeniorTitles } = resolveMatchOptions(profile.yearsExperience, opts);
    const seeker = { location: profile.location, languages: profile.languages ?? [], searchPref: opts.locationPref };

    const run = async (gates?: { maxYears: number; isCurrentStudent: boolean }) => {
      const rows = await shortlistByVector(opts, dropSeniorTitles, profile.location, vectors[i], window, gates);
      const { kept } = applyJdGates<Ranked & { linkFresh: boolean }>(rows, maxYears, profile.isCurrentStudent, seeker);
      // A search asks a second, wider time when a full window leaves too few.
      return { kept, widened: kept.length < topK && rows.length === window };
    };
    const before = await run();
    const now = await run({ maxYears, isCurrentStudent: profile.isCurrentStudent });

    const linked = (rows: (Ranked & { linkFresh: boolean })[]) => rows.slice(0, topK).filter((r) => r.cand.applyUrl);
    console.log(
      `${p.id.padEnd(18)} ${String(window).padStart(7)} ${String(before.kept.length).padStart(21)} ${String(now.kept.length).padStart(4)} ${String(before.widened).padStart(21)} ${String(now.widened).padStart(5)} ${String(linked(before.kept).length).padStart(39)} ${String(linked(now.kept).filter((r) => !r.linkFresh).length).padStart(4)}`,
    );
  }
  await cost(profiles, vectors);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
