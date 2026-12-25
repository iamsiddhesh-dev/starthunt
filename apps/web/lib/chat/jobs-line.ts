// What the model is told about job cards it put on screen. The cards themselves
// are UI, and a reloaded or later turn has no tool results, so this is all it
// can know about them afterwards. With titles alone it made up what a job asked
// for and paid.

import type { RankedMatch } from "@/lib/agent/match";

type Card = Pick<RankedMatch, "title" | "company"> &
  Partial<Pick<RankedMatch, "location" | "workLabel" | "score" | "gaps" | "rationale">>;

// Five cards, not forty rows of jsonb.
const SHOWN = 5;

function line(card: Card, i: number): string {
  const gaps = card.gaps?.slice(0, 3).map((g) => g.slice(0, 80));
  const facts = [
    card.location,
    card.workLabel,
    card.score === undefined ? null : `score ${card.score}`,
    gaps?.length ? `gaps: ${gaps.join("; ")}` : "no gaps listed",
  ].filter(Boolean);
  // The reason on the card. Without it the model said "your stack matches" anyway.
  const why = card.rationale?.replace(/\s+/g, " ").trim().slice(0, 200);
  return `${i + 1}. ${card.title} @ ${card.company} (${facts.join(", ")})${why ? `. why: ${why}` : ""}`;
}

export function jobsLine(jobs: Card[]): string {
  const noun = jobs.length === 1 ? "job card" : "job cards";
  if (jobs.length === 0) return `(showed 0 ${noun})`;
  const rest = jobs.length > SHOWN ? `\n+${jobs.length - SHOWN} more cards, not listed here` : "";
  return `(showed ${jobs.length} ${noun}. this is all you know about them, not their pay, team, level or full requirements:
${jobs.slice(0, SHOWN).map(line).join("\n")}${rest})`;
}
