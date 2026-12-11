// What the harvester's columns save a search, over the 4 golden profiles.
// Read-only on the database; one embedding request, no re-rank.
//
//   pnpm --filter web measure:search
//
// "before" is the shortlist without the SQL gates, with every apply link checked
// live. "now" is what a search runs.

import { applyJdGates, resolveMatchOptions, type Ranked } from "@starthunt/core";
import { embeddingTextFor, loadProfiles, matchProfileFor } from "../eval/golden";
import { shortlistByVector, type MatchOptions } from "@/lib/agent/match";
import { embedTexts } from "@/lib/llm";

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
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
