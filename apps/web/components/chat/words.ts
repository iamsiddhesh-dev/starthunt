// Small pieces of text the chat builds from data. Pure, so they are tested
// without a browser (tests/chat-words.test.ts).

import type { WorkLabel } from "@starthunt/core";

const WORK: Record<WorkLabel, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  "on-site": "On-site",
  "listed as remote": "Listed as remote",
};

/** "Acme · Pune · Hybrid". The kind of work is left off when the place says it. */
export function jobMeta(job: { company: string; location: string | null; workLabel?: WorkLabel | null }): string {
  const work = job.workLabel && !job.location?.toLowerCase().includes(job.workLabel) ? WORK[job.workLabel] : null;
  return [job.company, job.location, work].filter(Boolean).join(" · ");
}

export function jobFacts(job: { teamSize: number | null; hiringSignal: "verified" | "inferred" }): string {
  const opening = job.hiringSignal === "verified" ? "opening verified" : "opening inferred";
  return job.teamSize ? `Team of ${job.teamSize}, ${opening}` : `Opening ${job.hiringSignal}`;
}

/** How long ago, as a past chat shows it. */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  // "Now" is kept for the chat they are in.
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (24 * 60))}d`;
}

/**
 * The past chats worth listing, each with its name. A thread with no title has
 * nothing in it, so it shows only while they are in it.
 */
export function listed<T extends { id: string; title: string | null }>(
  threads: T[],
  currentId: string | null,
): (T & { name: string })[] {
  return threads
    .filter((t) => t.title || t.id === currentId)
    // The paperclip that marks a file in the thread is not part of a name.
    .map((t) => ({ ...t, name: t.title?.replace(FILE_MARK, "") ?? "New chat" }));
}

/** Under the 4.5 MB Vercel takes (app/api/profile/route.ts). */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** What an upload's file message starts with, as it is stored in the thread. */
export const FILE_MARK = "📎 ";

/** The line for a file that was not taken: ours for size, the server's otherwise. */
export function uploadProblem(status: number | "too-big", error?: string): string {
  if (status === "too-big" || status === 413) {
    return "I couldn't take that one, it's over 4 MB. Try a smaller PDF.";
  }
  // Their file is fine: a daily limit, or our side being down.
  if ((status === 429 || status === 503) && error) return error;
  return error ? `I couldn't open that one. ${error}` : "I couldn't open that one. Try another file.";
}
