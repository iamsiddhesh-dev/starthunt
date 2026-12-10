// The line under the job cards when the model has not written one, usually
// because the search has just spent the minute's tokens. Built from the results
// alone, so it costs nothing and cannot fail.

import type { RankedMatch } from "@/lib/agent/match";

/** `jobs` are best first, as runMatch returns them. */
export function topMatchesLine(jobs: Pick<RankedMatch, "title" | "company">[]): string {
  const [first, second] = jobs.slice(0, 2).map((j) => `${j.title.trim()} at ${j.company.trim()}`);
  if (!second) return `1 role up there ☝️ — ${first}. want to dig into it?`;
  return `${jobs.length} roles up there ☝️ — top of the list: ${first}, then ${second}. tell me which one to dig into.`;
}
