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

/** The names in a person's own LinkedIn address, for an export with no other
 *  source of them: linkedin.com/in/first-last-1a2b. */
function namesFromProfileAddress(text: string): string {
  const handle = /linkedin\.com\/in\/([\p{L}\p{N}._%-]{2,100})/iu.exec(text)?.[1] ?? "";
  return handle
    .split(/[-_.]/)
    .filter((p) => /^\p{L}{3,}$/u.test(p))
    .slice(0, 2)
    .join(" ");
}

/** A function that removes these people and any way to reach them. */
export function scrubber(names: (string | null | undefined)[], linkedinText?: string | null): (text: string) => string {
  const known = [...names, linkedinText ? namesFromProfileAddress(linkedinText) : null];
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
 *  from the summary or the experience on. That leaves out the name, headline
 *  and contact block. Text without those headings comes back whole. */
export function linkedinWork(text: string): string {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const start = lines.findIndex((l) => l === "Summary" || l === "Experience");
  if (start < 0) return text;
  const top: string[] = [];
  const skills = lines.indexOf("Top Skills");
  if (skills >= 0 && skills < start) {
    // LinkedIn lists three at most.
    for (const line of lines.slice(skills + 1, skills + 4)) {
      if (HEADINGS.has(line)) break;
      top.push(line);
    }
  }
  return [...(top.length ? ["Top Skills", ...top] : []), ...lines.slice(start)].join("\n");
}
