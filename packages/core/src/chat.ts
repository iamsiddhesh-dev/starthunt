// The line with the job cards when the model has not written one, usually
// because the search has just spent the minute's tokens. Built from the results
// alone, so it costs nothing and cannot fail.

import type { RankedMatch } from "./types";

// The product writes no em dashes. Models do however they are told, so it is
// done here: a dash becomes a comma, a bullet's hyphen at the start of a line, or
// nothing where the line ends. A spaced en dash is one too; "12\u201318" is not.
const DASH = /[ \t]*\u2014[ \t]*|[ \t]+\u2013[ \t]+/g;

export function withoutEmDashes(text: string): string {
  return text
    .replace(/^([ \t]*)[\u2014\u2013][ \t]*/gm, "$1- ")
    .replace(DASH, (dash, at: number, whole: string) => {
      const before = whole[at - 1] ?? "";
      const after = whole[at + dash.length] ?? "";
      if (after === "" || /[\n.,;:!?)]/.test(after)) return "";
      return /[,;:.!?([]/.test(before) ? " " : ", ";
    });
}

/** `jobs` are best first, as runMatch returns them. */
export function topMatchesLine(jobs: Pick<RankedMatch, "title" | "company">[]): string {
  const [first, second] = jobs.slice(0, 2).map((j) => `${j.title.trim()} at ${j.company.trim()}`);
  // Shown above the cards, so it leads into them.
  if (!second) return `1 role worth a look: ${first}. Want to dig into it?`;
  return `${jobs.length} roles worth a look. I'd start with ${first}, then ${second}.`;
}
