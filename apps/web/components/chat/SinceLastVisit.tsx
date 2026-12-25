"use client";

// What changed while they were away: new openings for their last search, and
// applications due a follow-up. One line, which opens on a tap. Fetched once
// when the chat opens.

import { ArrowUpRight, ChevronDown, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { SinceLastVisit as Summary } from "@/lib/chat/since";
import { button, ICON, SMALL_ICON } from "./ui";
import { jobMeta } from "./words";

const NEXT_STEP: Record<string, string> = {
  applied: "First follow-up",
  followed_up_1: "Second follow-up",
  followed_up_2: "Final check-in",
};

function headline(newJobs: number, followups: number): string {
  return [
    newJobs ? `${newJobs} new ${newJobs === 1 ? "opening" : "openings"}` : "",
    followups ? `${followups} ${followups === 1 ? "follow-up" : "follow-ups"} due` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export default function SinceLastVisit({ onSearch }: { onSearch: () => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const [bumping, setBumping] = useState<string | null>(null);
  const [notSaved, setNotSaved] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/since-last-visit")
      .then((res) => (res.ok ? res.json() : null))
      .then(setSummary)
      .catch(() => setSummary(null));
  }, []);

  async function bumpSent(id: string) {
    setBumping(id);
    setNotSaved(null);
    try {
      const res = await fetch("/api/applications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) throw new Error(`PATCH ${res.status}`);
      setSummary((prev) => prev && { ...prev, followups: prev.followups.filter((a) => a.id !== id) });
    } catch {
      setNotSaved(id);
    } finally {
      setBumping(null);
    }
  }

  if (closed || !summary || (!summary.newJobs && !summary.followups.length)) return null;
  const { newJobs, closest, followups } = summary;

  return (
    <div className="chat-col chat-col-box relative z-10 shrink-0 pb-3.5 max-md:px-3 md:pb-[22px]">
      <section aria-label="Since your last visit" className="rise overflow-hidden rounded-[18px] border border-bone/16 bg-panel">
        <div className="flex items-center py-1 pr-1">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="flex min-h-[46px] min-w-0 flex-1 items-center gap-2.5 pl-4 text-left text-base"
          >
            <span className="truncate font-medium">{headline(newJobs, followups.length)}</span>
            <ChevronDown {...SMALL_ICON} className={`shrink-0 text-dim transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
          </button>
          <button type="button" onClick={() => setClosed(true)} aria-label="Dismiss" className={button.icon}>
            <X {...ICON} />
          </button>
        </div>

        <div className={`grid transition-[grid-template-rows] duration-[380ms] ease-out-soft ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
          <div className={`no-bar max-h-[min(420px,50dvh)] min-h-0 overflow-y-auto ${open ? "visible" : "invisible"}`}>
            <div className="flex flex-col gap-[18px] px-4 pt-1 pb-4">
              {newJobs > 0 && (
                <div className="flex flex-col gap-0.5">
                  <h3 className="text-sm font-medium text-faint">New, closest to you first</h3>
                  {closest.map((job) => {
                    const inside = (
                      <span className="flex min-w-0 flex-1 flex-col leading-snug">
                        <span className="text-base font-medium">{job.title}</span>
                        <span className="text-sm text-dim">{jobMeta(job)}</span>
                      </span>
                    );
                    const row = "-mx-2.5 flex min-h-[54px] items-center gap-3 rounded-xl px-2.5 py-[5px]";
                    return job.applyUrl ? (
                      <a key={job.jobId} href={job.applyUrl} target="_blank" rel="noopener noreferrer" className={`${row} hover:bg-raise`}>
                        {inside}
                        <ArrowUpRight {...SMALL_ICON} className="shrink-0 text-faint" />
                      </a>
                    ) : (
                      <div key={job.jobId} className={row}>
                        {inside}
                      </div>
                    );
                  })}
                  <div className="pt-2">
                    <button
                      type="button"
                      className={button.outline}
                      onClick={() => {
                        setClosed(true);
                        onSearch();
                      }}
                    >
                      Search again
                    </button>
                  </div>
                </div>
              )}

              {followups.length > 0 && (
                <div className="flex flex-col gap-1">
                  <h3 className="text-sm font-medium text-faint">Follow up today</h3>
                  {followups.map((a) => (
                    <div key={a.id} className="flex items-center gap-3">
                      <span className="flex min-w-0 flex-1 flex-col leading-snug">
                        <span className="text-base font-medium">{a.company}</span>
                        <span className="text-sm text-dim">
                          {a.title}. {NEXT_STEP[a.status] ?? a.status}
                        </span>
                        {notSaved === a.id && (
                          <span role="alert" className="text-sm">
                            Couldn&apos;t save that. Try again.
                          </span>
                        )}
                      </span>
                      <button type="button" className={button.outline} onClick={() => bumpSent(a.id)} disabled={bumping === a.id}>
                        Mark sent
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
