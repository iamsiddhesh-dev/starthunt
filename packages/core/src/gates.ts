// The filters that run on a job description after the SQL shortlist.

import { ineligibleReason, type Ineligible, type Seeker } from "./eligibility";
import { stripHtml } from "./text";
import type { Candidate } from "./types";

// Parse the strictest "N years (of) experience" requirement out of a JD. Returns
// the required minimum years, or null if the JD states none. Only counts a
// number when it sits next to experience-ish context, so "founded 6 years ago"
// or "10 years of combined team experience" don't masquerade as a requirement.
export function requiredYears(description: string | null): number | null {
  if (!description) return null;
  const text = stripHtml(description).toLowerCase();
  let max: number | null = null;
  // "3-5", "3–5", "3 to 5" and "3+ to 5+" all ask for 3.
  const re = /\b(\d{1,2})\s*\+?\s*(?:(?:[-–—]|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?)\b/g;
  for (const m of text.matchAll(re)) {
    const n = Number(m[1]);
    if (n < 1 || n > 20) continue;
    const idx = m.index ?? 0;
    const ctx = text.slice(Math.max(0, idx - 45), idx + m[0].length + 25);
    if (/experience|background|professional|industry|track record|hands-on|yoe/.test(ctx)) {
      max = Math.max(max ?? 0, n);
    }
  }
  return max;
}

// Detects a JD requiring the candidate to be an ACTIVE student (a real failure
// mode seen in production: a graduated candidate was shown roles explicitly
// scoped to students currently pursuing a degree — a categorically wrong
// match no amount of skill overlap should paper over). Matches phrasing like
// "currently pursuing", "must be enrolled", "expected graduation", rather than
// a bare "student" mention (which can appear in unrelated context, e.g. "we
// hire from top student communities").
const ACTIVE_STUDENT_RX =
  /currently (?:pursuing|enrolled)|must be enrolled|actively enrolled|expected graduation|anticipated graduation|graduating in \d{4}|current(?:ly)? (?:a )?(?:university|college) student|penultimate.year|final.year student/i;

export function requiresActiveEnrollment(description: string | null): boolean {
  if (!description) return false;
  return ACTIVE_STUDENT_RX.test(stripHtml(description));
}

/**
 * The seniority gate implied by the candidate's years of experience. A 0-year
 * fresher gets maxYears=2 (so "3+ years" roles are dropped) and senior-titled
 * roles excluded outright.
 */
export function seniorityDefaults(yearsExperience: number) {
  return {
    maxYears: Math.max(2, yearsExperience + 1),
    dropSeniorTitles: yearsExperience <= 1,
    // Someone with a year of work behind them is past internships, unless they
    // are studying or ask for one (matchConditions in the app checks both).
    dropInternships: yearsExperience >= 1,
  };
}

/** Drops the jobs the candidate cannot get, and counts why. */
export function applyJdGates<T extends { cand: Pick<Candidate, "description"> & { location?: string | null } }>(
  rows: T[],
  maxYears: number,
  isCurrentStudent: boolean,
  // Who is searching. Without it the language and place gates are skipped.
  seeker?: Seeker,
): { kept: T[]; yearsDropped: number; enrollmentDropped: number; ineligible: Record<Ineligible, number> } {
  let yearsDropped = 0;
  let enrollmentDropped = 0;
  const ineligible: Record<Ineligible, number> = { language: 0, office: 0, region: 0 };
  const kept = rows.filter((r) => {
    const req = requiredYears(r.cand.description);
    if (req !== null && req > maxYears) {
      yearsDropped++;
      return false;
    }
    // A graduated candidate should never see a role scoped to active students
    // (a categorically wrong match, not a skill-overlap question) — and
    // symmetrically, a current student shouldn't be gated OUT of those roles.
    if (requiresActiveEnrollment(r.cand.description) && !isCurrentStudent) {
      enrollmentDropped++;
      return false;
    }
    const why =
      seeker &&
      ineligibleReason({ location: r.cand.location ?? null, description: r.cand.description }, seeker);
    if (why) {
      ineligible[why]++;
      return false;
    }
    return true;
  });
  return { kept, yearsDropped, enrollmentDropped, ineligible };
}
