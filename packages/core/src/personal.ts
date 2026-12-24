// Taking a person out of text that goes to a service which may learn from it
// (the profile embedding). Skills are never touched: a person called Ruby still
// knows Ruby.

// Every repeat is bounded, so a long run of odd text cannot make these slow.
const EMAIL = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g;
const WEB_ADDRESS = /(?:https?:\/\/|www\.)\S{1,500}/gi;
const PROFILE_ADDRESS = /(?:linkedin|github|gitlab|behance|dribbble|twitter|x)\.com\/\S{1,200}/gi;
// A phone number has at least ten digits, which "2019 - 2023" does not.
const DIGIT_RUN = /\+?\(?\d[\d ().-]{8,24}\d/g;
const PHONE_DIGITS = 10;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Only as a word of its own, in any alphabet. */
const word = (source: string, flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, flags);
const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

function namePatterns(name: string): RegExp[] {
  const parts = name.split(/[^\p{L}\p{M}'’]+/u).filter((p) => p.length >= 2);
  if (!parts.length) return [];
  // One part alone only where it is written as a name, or "Will" would take
  // every "will" with it.
  const single = [...new Set(parts.flatMap((p) => [capitalised(p), p.toUpperCase()]))];
  const patterns = [word(single.map(escape).join("|"), "gu")];
  // The whole name however it is joined: "Aarav Mehta", "aarav-mehta", "aaravmehta".
  if (parts.length > 1) patterns.unshift(word(parts.map(escape).join("[\\s._-]{0,3}"), "giu"));
  return patterns;
}

// A LinkedIn PDF prints "Page 2 of 4" on a line of its own, or on the end of
// whatever line is last on the page, a heading included.
const PAGE_FOOTER = /\bPage \d{1,3} of \d{1,3}\b/g;
const linesOf = (text: string) =>
  text.split("\n").map((l) => l.replace(PAGE_FOOTER, "").trim()).filter(Boolean);

const lettersOf = (s: string) => s.replace(/[^\p{L}]/gu, "").toLowerCase();

// The address can wrap after "/in/" or after a hyphen in the person's handle.
const HANDLE = /linkedin\.com\/in\/\s{0,3}([\p{L}\p{N}._%-]{2,100}(?:(?<=-)\n[\p{L}\p{N}._%-]{1,60})?)/iu;

/** The person's name in a LinkedIn export, which has no other source of it. The
 *  handle in their own address usually spells the line their name is on, even
 *  glued together with a number after it. */
function nameFromProfileAddress(text: string): string {
  const handle = HANDLE.exec(text)?.[1].replace("\n", "") ?? "";
  // "asha-rao-1a2b3c" and "asharao42" both say Asha Rao.
  const parts = handle
    .split(/[-_.]/)
    .map((p) => p.replace(/\p{N}+$/u, ""))
    .filter((p) => /^\p{L}+$/u.test(p));
  const spelt = parts.join("").toLowerCase();
  if (!spelt) return "";
  const line = linesOf(text).find((l) => l.length < 80 && lettersOf(l) === spelt);
  return line ?? parts.filter((p) => p.length >= 3).slice(0, 2).join(" ");
}

/** A function that removes these people and any way to reach them. */
export function scrubber(names: (string | null | undefined)[], linkedinText?: string | null): (text: string) => string {
  const known = [...names, linkedinText ? nameFromProfileAddress(linkedinText) : null];
  const patterns = known.flatMap((n) => (n ? namePatterns(n) : []));
  return (text) => {
    let out = text
      .replace(EMAIL, "")
      .replace(WEB_ADDRESS, "")
      .replace(PROFILE_ADDRESS, "")
      .replace(DIGIT_RUN, (run) => (run.replace(/\D/g, "").length >= PHONE_DIGITS ? "" : run));
    for (const pattern of patterns) out = out.replace(pattern, "");
    return out.replace(/[^\S\n]{2,}/g, " ").trim();
  };
}

const HEADINGS = new Set([
  "Contact", "Top Skills", "Languages", "Certifications", "Honors-Awards",
  "Publications", "Patents", "Summary", "Experience", "Education",
]);

/** The working part of a LinkedIn profile PDF: its top skills, and everything
 *  from the summary or the experience up to the education. That leaves out the
 *  name, headline, contact block and schools, as a resume's text does. Text
 *  without those headings is only rid of page footers. */
export function linkedinWork(text: string): string {
  const lines = linesOf(text);
  const start = lines.findIndex((l) => l === "Summary" || l === "Experience");
  if (start < 0) return lines.join("\n");
  const education = lines.lastIndexOf("Education");
  const top: string[] = [];
  const skills = lines.indexOf("Top Skills");
  if (skills >= 0 && skills < start) {
    // LinkedIn lists three at most.
    for (const line of lines.slice(skills + 1, skills + 4)) {
      if (HEADINGS.has(line)) break;
      top.push(line);
    }
  }
  const work = lines.slice(start, education > start ? education : undefined);
  return [...(top.length ? ["Top Skills", ...top] : []), ...work].join("\n");
}
