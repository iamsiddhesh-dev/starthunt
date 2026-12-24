"use client";

// What a search found: the best match as a card with its reason, the rest as
// two-line rows. Everything else about a job is in its panel (JobPanel.tsx).

import { ChevronRight } from "lucide-react";
import { useState } from "react";
import Markdown from "./LazyMarkdown";
import type { RankedMatch } from "./types";
import { button, Claw, SMALL_ICON } from "./ui";
import { jobMeta } from "./words";

// The card and four rows, before "Show more".
const SHOWN = 5;

export default function JobResults({
  jobs,
  openId,
  applied,
  onOpen,
  onRemoteOnly,
}: {
  jobs: RankedMatch[];
  /** The job whose panel is open. */
  openId: string | null;
  applied: (job: RankedMatch) => boolean;
  onOpen: (job: RankedMatch) => void;
  /** Given only for the newest search, while it can still be narrowed. */
  onRemoteOnly?: () => void;
}) {
  const [all, setAll] = useState(false);
  const [top, ...rest] = [...jobs].sort((a, b) => b.score - a.score);
  if (!top) return null;
  const rows = all ? rest : rest.slice(0, SHOWN - 1);
  const hidden = rest.length - rows.length;

  return (
    <div className="flex flex-col gap-4 md:gap-[22px]">
      <button
        type="button"
        onClick={() => onOpen(top)}
        className={`rise group flex w-full flex-col gap-3 rounded-3xl border bg-panel p-5 text-left transition hover:border-bone/50 md:gap-3.5 md:px-7 md:py-[26px] ${
          openId === top.jobId ? "border-bone/60" : "border-bone/16"
        }`}
        style={{ animationDelay: ".1s" }}
      >
        <span className="flex w-full flex-col gap-1.5 md:flex-row md:items-start md:justify-between md:gap-4">
          <span className="flex min-w-0 flex-col gap-[3px]">
            <span className="font-hunt text-2xl leading-tight font-bold wrap-anywhere md:text-[28px]">{top.title}</span>
            <span className="text-base leading-snug text-dim">{jobMeta(top)}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2 text-base font-medium md:pt-[5px]">
            {applied(top) && (
              <>
                <Claw size={18} />
                <span className="sr-only">Applied</span>
              </>
            )}
            {Math.round(top.score)}% match
          </span>
        </span>
        <span className="max-w-[54ch] text-base leading-normal">
          <Markdown inline text={top.rationale} />
        </span>
        <span className="flex items-center gap-[7px] text-base font-medium">
          See how to pitch it
          <ChevronRight {...SMALL_ICON} className="transition-transform group-hover:translate-x-1" />
        </span>
      </button>

      {rows.length > 0 && (
        <section aria-label="More matches" className="-mx-3.5 flex flex-col gap-0.5">
          {rows.map((job, i) => (
            <button
              key={job.jobId}
              type="button"
              onClick={() => onOpen(job)}
              className={`rise group flex min-h-[62px] w-full items-center gap-3.5 rounded-[14px] px-3.5 py-2 text-left transition hover:bg-panel ${
                openId === job.jobId ? "bg-raise" : ""
              }`}
              style={{ animationDelay: `${all && i >= SHOWN - 1 ? (i - SHOWN + 1) * 0.04 : 0.2 + i * 0.07}s` }}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-base leading-snug font-medium">{job.title}</span>
                <span className="truncate text-sm leading-snug text-dim">{jobMeta(job)}</span>
              </span>
              {applied(job) && (
                <span className="flex items-center gap-1.5 text-sm text-dim">
                  <Claw />
                  <span className="max-md:sr-only">Applied</span>
                </span>
              )}
              <ChevronRight
                {...SMALL_ICON}
                className="hidden -translate-x-2 text-faint opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:opacity-100 md:block"
              />
              <span className="min-w-[38px] text-right text-base text-dim">{Math.round(job.score)}%</span>
            </button>
          ))}
        </section>
      )}

      {(hidden > 0 || onRemoteOnly) && (
        <div className="rise flex flex-wrap gap-2.5" style={{ animationDelay: ".45s" }}>
          {hidden > 0 && (
            <button type="button" className={button.outline} onClick={() => setAll(true)}>
              Show {hidden} more
            </button>
          )}
          {onRemoteOnly && (
            <button type="button" className={button.outline} onClick={onRemoteOnly}>
              Remote only
            </button>
          )}
        </div>
      )}
    </div>
  );
}
