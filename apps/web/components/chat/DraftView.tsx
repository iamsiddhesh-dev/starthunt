"use client";

// The email and LinkedIn message for one job, inside its panel. The email is one
// card with its subject and body labelled, each with its own copy button.

import { Check, ChevronLeft, Copy, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { RankedMatch } from "./types";
import { button, ICON, SMALL_ICON } from "./ui";

interface Drafts {
  email: { subject: string; body: string };
  linkedin: { body: string };
}

const LINKEDIN_MAX = 300;
const COPIED_MS = 1_500;
const UNREACHED = "Couldn't reach the server for that one. Your job and your resume are fine.";

// The lines drawn while it is being written, as shares of the width.
const SUBJECT_LINES = [78];
const BODY_LINES = [42, 94, 100, 88, 97, 60, 34];

/** Which copy button was just used, for its "Copied". */
function useCopy() {
  const [copied, setCopied] = useState("");
  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(""), COPIED_MS);
    } catch {
      // Clipboard blocked: the text can still be selected.
    }
  };
  return { copied, copy };
}

function Field({ heading, action, children }: { heading: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="py-1 pr-1 pb-4 pl-[18px] not-first:border-t not-first:border-bone/18">
      <div className="flex min-h-11 items-center justify-between">
        <h3 className="text-sm font-medium text-faint">{heading}</h3>
        {action}
      </div>
      <div className="pr-3.5">{children}</div>
    </div>
  );
}

function Lines({ widths }: { widths: number[] }) {
  return (
    <div aria-hidden className="flex flex-col gap-3.5 pt-1.5 pb-1">
      {widths.map((width, i) => (
        <span key={i} className="inkline" style={{ width: `${width}%`, animationDelay: `${i * 0.16}s` }} />
      ))}
    </div>
  );
}

const card = "rise shrink-0 rounded-[18px] border border-bone/18 bg-ink";

export default function DraftView({
  job,
  onBack,
  onClose,
}: {
  job: RankedMatch;
  onBack: () => void;
  onClose: () => void;
}) {
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tab, setTab] = useState<"email" | "linkedin">("email");
  const { copied, copy } = useCopy();
  // Escape is the panel's: it closes the whole thing.
  const backRef = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);

  const write = useCallback(
    async (regenerate: boolean) => {
      try {
        const res = await fetch("/api/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ matchId: job.matchId, regenerate }),
        });
        const json = (await res.json().catch(() => ({}))) as { drafts?: Drafts; error?: string };
        if (res.ok && json.drafts) setDrafts(json.drafts);
        else setProblem(json.error ?? UNREACHED);
      } catch (err) {
        console.error("[drafts] request failed:", err);
        setProblem(UNREACHED);
      }
    },
    [job.matchId],
  );

  // The server keeps what it wrote, so opening this again costs nothing.
  useEffect(() => {
    backRef.current?.focus();
    if (asked.current) return;
    asked.current = true;
    void write(false);
  }, [write]);

  const again = () => {
    setDrafts(null);
    setProblem(null);
    void write(true);
  };

  const copyButton = (key: string, label: string, text: string) =>
    copied === key ? (
      <span role="status" className="rise flex h-11 min-w-11 items-center gap-1.5 pr-3 text-sm">
        <Check {...SMALL_ICON} />
        Copied
      </span>
    ) : (
      <button type="button" aria-label={label} onClick={() => copy(key, text)} className={`${button.icon} text-dim`}>
        <Copy {...ICON} />
      </button>
    );

  return (
    <>
      <div className="flex shrink-0 items-center justify-between px-2.5 pt-3 md:px-4 md:pt-[18px]">
        <button
          ref={backRef}
          type="button"
          onClick={onBack}
          className="flex min-h-11 items-center gap-1.5 rounded-xl pr-3.5 pl-2 text-base text-dim hover:bg-raise"
        >
          <ChevronLeft {...SMALL_ICON} />
          Back to the job
        </button>
        <button type="button" aria-label="Close job" onClick={onClose} className={button.icon}>
          <X {...ICON} />
        </button>
      </div>

      <div className="rise flex shrink-0 flex-col gap-4 px-[22px] pt-2.5 md:px-7">
        <h2 className="font-hunt text-2xl leading-tight font-bold text-balance wrap-anywhere">Write to {job.company}</h2>
        {!problem && (
          <div role="tablist" aria-label="Kind of message" className="grid grid-cols-2 gap-1 rounded-[15px] bg-ink p-1">
            {(["email", "linkedin"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                role="tab"
                aria-selected={tab === kind}
                onClick={() => setTab(kind)}
                className={`min-h-11 rounded-[11px] text-base font-medium ${tab === kind ? "bg-raise text-bone" : "text-dim"}`}
              >
                {kind === "email" ? "Email" : "LinkedIn"}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="no-bar flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-[18px] pt-4 pb-[30px] [mask-image:linear-gradient(#000_calc(100%-26px),transparent)] md:px-7 md:pt-5">
        {problem ? (
          <p role="alert" className="rise mt-1.5 text-base leading-relaxed">
            {problem}
          </p>
        ) : !drafts ? (
          <>
            <p role="status" className="text-base text-dim">
              Writing an email and a LinkedIn message
            </p>
            <div className={card}>
              <Field heading="Subject">
                <Lines widths={SUBJECT_LINES} />
              </Field>
              <Field heading="Body">
                <Lines widths={BODY_LINES} />
              </Field>
            </div>
          </>
        ) : tab === "email" ? (
          <div className={card}>
            <Field heading="Subject" action={copyButton("subject", "Copy subject", drafts.email.subject)}>
              <p className="text-base leading-snug font-medium text-pretty wrap-anywhere">{drafts.email.subject}</p>
            </Field>
            <Field heading="Body" action={copyButton("body", "Copy body", drafts.email.body)}>
              <p className="text-base leading-relaxed text-pretty whitespace-pre-wrap wrap-anywhere">{drafts.email.body}</p>
            </Field>
          </div>
        ) : (
          <div className={card}>
            <Field heading="Message">
              <p className="text-base leading-relaxed text-pretty whitespace-pre-wrap wrap-anywhere">{drafts.linkedin.body}</p>
              <p className={`mt-3 text-sm ${drafts.linkedin.body.length > LINKEDIN_MAX ? "text-alert" : "text-faint"}`}>
                {drafts.linkedin.body.length} of {LINKEDIN_MAX} characters
              </p>
            </Field>
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-col gap-1.5 px-[18px] pt-3 pb-5 md:px-7 md:pt-3.5 md:pb-[26px]">
        {problem ? (
          <button type="button" onClick={again} className={`${button.main} min-h-[50px] w-full rounded-[14px]`}>
            Try again
          </button>
        ) : drafts ? (
          <>
            <button
              type="button"
              className={`${button.main} min-h-[50px] w-full rounded-[14px]`}
              onClick={() =>
                copy(
                  "all",
                  tab === "email" ? `Subject: ${drafts.email.subject}\n\n${drafts.email.body}` : drafts.linkedin.body,
                )
              }
            >
              {copied === "all" ? "Copied" : tab === "email" ? "Copy email" : "Copy message"}
            </button>
            <button type="button" className={`${button.quiet} w-full`} onClick={again}>
              Write it again
            </button>
          </>
        ) : null}
      </div>
    </>
  );
}
