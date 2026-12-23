// What the model is told about job cards it put on screen. The cards themselves
// are UI, and a reloaded or later turn has no tool results, so this line is all
// it can know about them afterwards.

import type { RankedMatch } from "@/lib/agent/match";

// Deliberately short: five titles, not forty rows of jsonb.
export function jobsLine(jobs: Pick<RankedMatch, "title" | "company">[]): string {
  const named = jobs
    .slice(0, 5)
    .map((j) => `${j.title} @ ${j.company}`)
    .join(", ");
  const rest = jobs.length > 5 ? `, +${jobs.length - 5} more` : "";
  const noun = jobs.length === 1 ? "job card" : "job cards";
  return `(showed ${jobs.length} ${noun}: ${named}${rest})`;
}
