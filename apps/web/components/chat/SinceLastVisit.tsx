"use client";

// What changed while they were away: new openings for their last search, and
// applications due a follow-up. Fetched once when the chat opens.

import { useEffect, useState } from "react";
import type { SinceLastVisit as Summary } from "@/lib/chat/since";

const NEXT_STEP: Record<string, string> = {
  applied: "send bump #1",
  followed_up_1: "send bump #2",
  followed_up_2: "final check-in",
};

export default function SinceLastVisit({ onSearch }: { onSearch: () => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [closed, setClosed] = useState(false);
  const [bumping, setBumping] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/since-last-visit")
      .then((res) => (res.ok ? res.json() : null))
      .then(setSummary)
      .catch(() => setSummary(null));
  }, []);

  async function bumpSent(id: string) {
    setBumping(id);
    try {
      await fetch("/api/applications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setSummary((prev) => prev && { ...prev, followups: prev.followups.filter((a) => a.id !== id) });
    } finally {
      setBumping(null);
    }
  }

  if (closed || !summary || (!summary.newJobs && !summary.followups.length)) return null;
  const { newJobs, closest, followups } = summary;

  return (
    <section
      aria-label="Since your last visit"
      className="scroll-slim mx-3 mt-2 max-h-[45%] shrink-0 overflow-y-auto rounded-xl bg-amber-500/10 p-3 text-[12.5px] text-amber-100"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-amber-200">since your last visit</h2>
        <button type="button" onClick={() => setClosed(true)} aria-label="Close" className="px-1 text-amber-200">
          ✕
        </button>
      </div>

      {newJobs > 0 && (
        <div className="mt-1">
          <p>
            {newJobs} new {newJobs === 1 ? "opening" : "openings"} for your last search. closest to your profile:
          </p>
          <ul className="mt-1 space-y-1">
            {closest.map((job) => (
              <li key={job.jobId}>
                {job.applyUrl ? (
                  <a href={job.applyUrl} target="_blank" rel="noopener noreferrer" className="underline">
                    {job.title} @ {job.company}
                  </a>
                ) : (
                  <span>
                    {job.title} @ {job.company}
                  </span>
                )}
                {job.location ? <span className="text-amber-200/70"> · {job.location}</span> : null}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              setClosed(true);
              onSearch();
            }}
            className="mt-2 rounded-full bg-amber-500/25 px-3 py-1 font-semibold text-amber-50"
          >
            search now
          </button>
        </div>
      )}

      {followups.length > 0 && (
        <div className="mt-2">
          <p className="font-semibold text-amber-200">follow up today</p>
          <ul className="mt-1 space-y-1">
            {followups.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2">
                <span>
                  {a.title} @ {a.company} · {NEXT_STEP[a.status] ?? a.status}
                </span>
                <button
                  type="button"
                  onClick={() => bumpSent(a.id)}
                  disabled={bumping === a.id}
                  className="shrink-0 rounded-full bg-amber-500/25 px-2 py-0.5 text-[11px] font-semibold disabled:opacity-60"
                >
                  {bumping === a.id ? "…" : "sent"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
