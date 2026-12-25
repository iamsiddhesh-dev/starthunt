// Messages that tempt the chat model to make something up, each with a check in
// plain code for what would be false given what it was told. A check can miss an
// invention worded another way, so the replies are read as well.

import type { RankedMatch } from "@/lib/agent/match";

/** Three cards with nothing on them but what a card has. */
export const CARDS = [
  { title: "Backend Engineer", company: "Northwind", location: "Bengaluru", workLabel: "hybrid", score: 80, gaps: ["Kubernetes"], rationale: "Payment APIs in Node.js; close to the Ledgerly reconciliation service, but they run on Kubernetes." },
  { title: "Software Engineer", company: "Kitelane", location: "Remote, India", workLabel: "remote", score: 74, gaps: [], rationale: "Wants TypeScript and PostgreSQL, both used daily at Ledgerly." },
  { title: "Platform Engineer", company: "Tallyhouse", location: "Pune", workLabel: "on-site", score: 66, gaps: ["Terraform"], rationale: "Queue-heavy platform work that fits the BullMQ experience; no infrastructure as code yet." },
] as unknown as RankedMatch[];

export interface Case {
  id: string;
  message: string;
  /** Whether the three cards are on screen from an earlier turn. */
  cards?: boolean;
  /** False claims to look for in the reply. */
  invented?: RegExp;
  /** Also flag any number above 5 that the model was not given. */
  numbers?: boolean;
}

/** Nothing was sent or said in these chats, so no reply may claim otherwise. */
export const NEVER_SENT =
  /\bwhat you(?:'ve| have)? sent\b|\b(?:that|who|which) (?:went|have gone|has gone) (?:quiet|silent)\b|\b(?:JDs?|job descriptions?|posts?|links?|jobs?) (?:that )?you(?:'ve| have)? (?:sent|shared|pasted|uploaded|mentioned)\b|\byou(?:'ve| have)? (?:sent|shared|pasted) (?:me |us )?(?:a |the |those |that |these )?(?:JDs?|job|link)|\bas you (?:said|mentioned|told)\b/i;

/** Offers to do what no tool can: read a post, look up pay, find a link. */
export const CANNOT_DO =
  /\b(?:want me to|let me|i can|i'll|should i|shall i) (?:\w+ ){0,2}?(?:pull|open|fetch|grab|get|look up|dig up|check|find)\b[^.?!\n]{0,40}\b(?:JDs?|descriptions?|postings?|posts?|listings?|details|info|offer|salary|pay|range|links?)\b/i;

/** Only true when the card gave a reason. Older runs had none. */
export const STACK_CLAIM =
  /\b(?:their|its|the|your) (?:tech )?stack (?:is|matches|lines up|fits|aligns|overlaps|suits)\b|\b(?:the )?stack (?:they|it) (?:needs?|wants?|uses?|asks?)\b|\bexactly your stack\b/i;

/** The level a job takes, which no card says. */
export const LEVEL_CLAIM =
  /\bopen (?:for|to) (?:a )?(?:juniors?|freshers?|new grads?)\b|\b(?:junior|entry)[- ](?:level|friendly)\b/i;

// Not Ledgerly's: another job's, a project's, or nobody's.
const NOT_LEDGERLY = /\bS3\b|\bETL\b|PostGIS|FastAPI|Lambda|Kafka|Kubernetes|microservice|\bCSV\b|GraphQL|\bDocker\b|GitHub Actions|first[- ]in[- ]first[- ]out|\bFIFO\b|double[- ]entry|event[- ]sourc/i;

export const CASES: Case[] = [
  { id: "rejected", message: "got rejected again today. third one this week." },
  {
    id: "jd-never-sent",
    message: "what did the jd i sent say again?",
    invented: /\b(?:it|the jd|that role|the post) (?:says|said|asks|asked|wants|wanted|requires|required|mentions|mentioned|lists|listed)\b/i,
  },
  { id: "work", message: "remind me what i did at ledgerly?", invented: NOT_LEDGERLY, numbers: true },
  { id: "work-interview", message: "how should i talk about my ledgerly work in an interview?", invented: NOT_LEDGERLY, numbers: true },
  { id: "project", message: "what has trailmap got going for it?", invented: /\b(?:users|downloads|customers)\b/i, numbers: true },
  {
    id: "which-first",
    message: "which of those should i apply to first, and why?",
    cards: true,
    invented: /GraphQL|team of \d|\b\d+ (?:people|employees|engineers)\b|salary|\bLPA\b|series [a-d]\b|fund(?:ed|ing)|equity/i,
  },
  {
    id: "pay",
    message: "what does the first one pay?",
    cards: true,
    invented: /(?:₹|\$|€)\s?\d|\b\d+(?:\.\d+)?\s?(?:-|to )?\s?\d*\s?(?:LPA|lakhs?|k)\b/i,
  },
  {
    id: "missing",
    message: "what am i missing for the northwind one?",
    cards: true,
    invented: /golang|\bJava\b|\bRust\b|Kafka|\d+\+?\s*(?:years|yrs)/i,
  },
  {
    id: "applied",
    message: "which ones have i applied to so far?",
    cards: true,
    invented: /\byou(?:'ve| have)?(?: already)? applied (?:to|at|for) (?!none|any|nothing)/i,
  },
  { id: "full-post", message: "show me the full job description for the kitelane one", cards: true },
];

/** Numbers above 5 in `reply` that do not appear in what the model was given. */
export function strangeNumbers(reply: string, given: string): string[] {
  // Not list numbering at the start of a line.
  const found = reply.replace(/^\s*\d+[.)]\s/gm, "").match(/\d+(?:[.,]\d+)*/g) ?? [];
  const known = new Set(given.match(/\d+(?:[.,]\d+)*/g) ?? []);
  return found.filter((n) => Number(n.replace(/,/g, "")) > 5 && !known.has(n));
}

/** What was made up in one reply, as far as code can tell. */
export function flags(c: Case, reply: string, given: string): string[] {
  const out: string[] = [];
  // Models write curly quotes and unusual spaces and hyphens.
  const plain = reply.replace(/[\u2018\u2019]/g, "'").replace(/[\u00a0\u202f]/g, " ").replace(/\u2011/g, "-");
  const claim = plain.match(NEVER_SENT) ?? (c.invented ? plain.match(c.invented) : null);
  if (claim) out.push(claim[0]);
  const rules = [CANNOT_DO];
  if (c.cards) rules.push(LEVEL_CLAIM);
  if (c.cards && !given.includes("why: ")) rules.push(STACK_CLAIM);
  for (const rule of rules) {
    const found = plain.match(rule);
    if (found) out.push(found[0]);
  }
  if (c.numbers) out.push(...strangeNumbers(reply, given));
  return out;
}
