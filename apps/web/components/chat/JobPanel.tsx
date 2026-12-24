"use client";

// One job, opened: why it fits, what to lead with, what is missing, and the
// message to send. A panel from the right on a wide screen, a sheet from below
// on a phone.

import { ArrowUpRight, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { track } from "@/lib/events";
import DraftView from "./DraftView";
import Markdown from "./LazyMarkdown";
import type { RankedMatch } from "./types";
import { button, Claw, ICON, SMALL_ICON, useOverlay } from "./ui";
import { jobFacts, jobMeta } from "./words";

// The closing movement, before the panel is taken away.
const CLOSE_MS = 200;

function Part({ heading, delay, children }: { heading: string; delay: number; children: ReactNode }) {
  return (
    <div className="rise flex flex-col gap-[5px]" style={{ animationDelay: `${delay}s` }}>
      <h3 className="text-sm font-medium text-faint">{heading}</h3>
      <div className="text-base leading-relaxed text-pretty">{children}</div>
    </div>
  );
}

export default function JobPanel({
  job,
  applied,
  onApplied,
  onClose,
}: {
  job: RankedMatch;
  applied: boolean;
  onApplied: (jobId: string) => void;
  onClose: () => void;
}) {
  const [writing, setWriting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);

  const close = () => {
    setClosing(true);
    setTimeout(onClose, CLOSE_MS);
  };
  const closeRef = useOverlay(close);

  async function markApplied() {
    setMarking(true);
    setMarkFailed(false);
    try {
      const res = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: job.jobId, companyName: job.company, roleTitle: job.title }),
      });
      if (!res.ok) throw new Error(String(res.status));
      track("marked_applied");
      onApplied(job.jobId);
    } catch (err) {
      console.error("[job] could not mark applied:", err);
      setMarkFailed(true);
    } finally {
      setMarking(false);
    }
  }

  return (
    <>
      {/* On a phone the chat behind is covered. On a wide screen it stays usable. */}
      <button
        type="button"
        tabIndex={-1}
        aria-label="Dismiss job"
        onClick={close}
        className={`veil fixed inset-0 z-30 bg-ink/72 transition-opacity md:hidden ${closing ? "opacity-0" : ""}`}
      />
      <aside
        aria-label="Job details"
        className={`panel-in fixed inset-x-0 bottom-0 z-30 flex flex-col rounded-t-[26px] border-t border-bone/22 bg-panel transition-[opacity,transform] duration-200 md:top-4 md:right-4 md:bottom-4 md:left-auto md:w-[440px] md:max-w-[calc(100%-32px)] md:rounded-[26px] md:border md:border-bone/13 ${
          writing ? "h-[min(770px,calc(100dvh-40px))]" : "h-[min(690px,calc(100dvh-40px))]"
        } md:h-auto ${closing ? "max-md:translate-y-full md:translate-x-[60px] md:opacity-0" : ""}`}
      >
        {writing ? (
          <DraftView job={job} onBack={() => setWriting(false)} onClose={close} />
        ) : (
          <>
            <div className="flex shrink-0 items-start justify-between gap-3 px-2.5 pt-3.5 pb-1 pl-[22px] md:pt-[22px] md:pr-4 md:pl-7">
              <div className="flex min-w-0 flex-col gap-[5px] pt-2">
                <h2 className="font-hunt text-2xl leading-tight font-bold text-balance wrap-anywhere">{job.title}</h2>
                <p className="text-base leading-snug text-dim">{jobMeta(job)}</p>
                <p className="text-sm leading-snug text-faint">{jobFacts(job)}</p>
              </div>
              <button ref={closeRef} type="button" aria-label="Close job" onClick={close} className={button.icon}>
                <X {...ICON} />
              </button>
            </div>

            <div className="no-bar flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-[22px] md:px-7">
              <Part heading={`Why it fits, ${Math.round(job.score)}% match`} delay={0.14}>
                <Markdown text={job.rationale} />
              </Part>
              <Part heading="Lead with this" delay={0.2}>
                <Markdown text={job.leadProof} />
                {job.standoutProject && <Markdown text={job.standoutProject} />}
              </Part>
              {job.gaps.length > 0 && (
                <Part heading="What's missing" delay={0.26}>
                  <Markdown text={job.gaps.join("\n\n")} />
                </Part>
              )}
            </div>

            <div className="flex shrink-0 flex-col gap-1.5 px-[18px] pt-3 pb-5 md:px-7 md:pt-3.5 md:pb-[26px]">
              {job.applyUrl && (
                <a
                  href={job.applyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => track("apply_clicked")}
                  className={`${button.main} min-h-[50px] w-full rounded-[14px]`}
                >
                  Apply on their site
                  <ArrowUpRight {...SMALL_ICON} />
                </a>
              )}
              <div className="grid grid-cols-2 gap-1.5">
                {job.matchId ? (
                  <button
                    type="button"
                    className={button.quiet}
                    onClick={() => {
                      track("draft_asked");
                      setWriting(true);
                    }}
                  >
                    Draft a message
                  </button>
                ) : (
                  <span />
                )}
                <button type="button" className={button.quiet} onClick={markApplied} disabled={applied || marking}>
                  {applied && <Claw size={18} />}
                  {applied ? "Applied" : marking ? "Marking" : "Mark applied"}
                </button>
              </div>
              {markFailed && (
                <p role="alert" className="text-center text-sm text-alert">
                  Couldn&apos;t save that. Try again.
                </p>
              )}
            </div>
          </>
        )}
      </aside>
    </>
  );
}
