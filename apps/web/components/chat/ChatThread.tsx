"use client";

// The conversation as it is read: their messages on the right, the agent's words
// plain on the left, job results under the words about them, and what is being
// done right now at the end.

import type { ChatAction } from "@starthunt/core";
import { Check, ChevronRight, FileText, Paperclip, RotateCcw } from "lucide-react";
import { useEffect, useRef } from "react";
import JobResults from "./JobResults";
import Markdown, { loadMarkdown } from "./LazyMarkdown";
import { arrange, type ThreadState } from "./thread";
import type { AttachKind, ChatMessage, RankedMatch } from "./types";
import ChatOpening from "@/components/ChatOpening";
import LoadFailed from "./LoadFailed";
import { button, ICON, Rings, SMALL_ICON } from "./ui";
import { FILE_MARK } from "./words";
import GoogleButton from "@/components/hunt/GoogleButton";

// Within this many pixels of the end counts as reading the newest message.
const AT_END_PX = 80;

const STARTERS = [
  "I don't have a resume handy, ask me instead",
  "Does this job fit me? I'll paste the post",
  "What can you actually do for me?",
];

const prose = "max-w-[60ch] text-base leading-[1.55] text-pretty md:text-lg";

function Said({ text }: { text: string }) {
  const own = "rise max-w-[82%] self-end rounded-2xl rounded-br bg-raise px-[15px] py-2.5 text-base";
  if (text.startsWith(FILE_MARK)) {
    return (
      <div className={`${own} flex items-center gap-[9px]`}>
        <FileText {...SMALL_ICON} className="shrink-0 text-dim" />
        <span className="wrap-anywhere">{text.slice(FILE_MARK.length)}</span>
      </div>
    );
  }
  // What they typed is shown as typed.
  return <div className={`${own} whitespace-pre-wrap wrap-anywhere`}>{text}</div>;
}

function Meme({ message }: { message: ChatMessage }) {
  return (
    <figure className="rise w-fit max-w-[260px] overflow-hidden rounded-2xl rounded-bl bg-raise">
      {/* Plain <img>: a remote host that next.config declares no pattern for. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={message.imageUrl} alt={message.imageAlt ?? "meme"} loading="lazy" className="block max-h-64 w-full object-cover" />
      {message.text && (
        <figcaption className="px-3.5 py-2 text-base leading-snug">
          <Markdown text={message.text} />
        </figcaption>
      )}
    </figure>
  );
}

function Working({ steps, afterFile, reading }: { steps: string[]; afterFile: boolean; reading: boolean }) {
  const list = reading ? ["Reading your resume"] : steps;
  // A search that follows an upload starts from the file that was just read.
  const done = !reading && list.length > 0 && afterFile ? ["Read your resume", ...list] : list;
  return (
    <div role="status" className={`flex gap-[18px] text-base ${done.length > 1 ? "items-start" : "items-center"}`}>
      <Rings />
      {done.length === 0 ? (
        <span>Thinking</span>
      ) : (
        <div className={`flex flex-col gap-2 ${done.length > 1 ? "pt-[7px]" : ""}`}>
          {done.map((step, i) => {
            const finished = i < done.length - 1;
            return (
              <div key={i} className={`rise flex items-center gap-[9px] ${finished ? "text-faint" : ""}`}>
                <span>{step}</span>
                {finished && <Check size={16} strokeWidth={1.7} className="shrink-0" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function ChatThread({
  thread,
  busy,
  reading,
  loading,
  failed,
  sends,
  openId,
  applied,
  onOpenJob,
  onRetry,
  onAction,
  onAttach,
  onStarter,
}: {
  thread: ThreadState;
  busy: boolean;
  /** Their file is being read. */
  reading: boolean;
  loading: boolean;
  /** Their chat could not be fetched: the two ways on. */
  failed: { onRetry: () => void; onNew: () => void } | null;
  /** Goes up when they send something. */
  sends: number;
  openId: string | null;
  applied: (job: RankedMatch) => boolean;
  onOpenJob: (job: RankedMatch) => void;
  onRetry: () => void;
  onAction: (action: ChatAction) => void;
  onAttach: (kind: AttachKind) => void;
  onStarter: (text: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  // Whether to keep the newest words in view. Off once they scroll up to read.
  const followRef = useRef(true);
  const { messages, draft, steps, actions } = thread;
  const shown = arrange(messages, draft);
  const newestJobs = messages.findLast((m) => m.kind === "jobs");
  const lastFromThem = messages.findLast((m) => m.role === "user");
  // Results are read from their first line, not from the bottom of the list.
  const resultsAt = !busy && shown.at(-1)?.kind === "jobs" ? shown.at(-1)!.id : null;

  useEffect(() => {
    // Ahead of the first reply.
    void loadMarkdown();
  }, []);

  useEffect(() => {
    followRef.current = true;
  }, [sends]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || !followRef.current) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const results = resultsAt && box.querySelector<HTMLElement>(`[data-results="${resultsAt}"]`);
    if (results) {
      // The words above the card come into view with it.
      const lead = results.previousElementSibling ?? results;
      const top = lead.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 12;
      box.scrollTo({ top, behavior: still ? "auto" : "smooth" });
      return;
    }
    // Words arrive many times a second, so they are followed without animation.
    box.scrollTo({ top: box.scrollHeight, behavior: still || draft ? "auto" : "smooth" });
  }, [messages, draft, steps, actions, busy, sends, resultsAt]);

  const empty = !loading && !busy && messages.length === 0;
  const buttons = actions.filter((a) => a !== "remote-only" || !newestJobs);

  return (
    <div
      ref={boxRef}
      onScroll={(e) => {
        const box = e.currentTarget;
        // Only their own scrolling up turns following off: a smooth scroll on
        // its way down is also "not at the end".
        if (box.scrollHeight - box.scrollTop - box.clientHeight < AT_END_PX) followRef.current = true;
      }}
      onWheel={(e) => {
        if (e.deltaY < 0) followRef.current = false;
      }}
      onTouchMove={() => {
        followRef.current = false;
      }}
      className="no-bar relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      <div className="chat-col-box flex flex-1 shrink-0 basis-auto flex-col">
        {failed ? (
          <LoadFailed {...failed} />
        ) : loading && messages.length === 0 && !busy ? (
          <div className="flex flex-1 flex-col justify-center pb-16 md:pb-20">
            <ChatOpening />
          </div>
        ) : empty ? (
          <div className="flex flex-1 flex-col justify-center gap-[26px] pt-2 pb-4 md:gap-[34px] md:pt-0 md:pb-10">
            <h1 className="rise font-hunt text-[34px] leading-[1.08] font-extrabold tracking-tight text-balance md:text-5xl">
              Show me your resume. I&apos;ll find who&apos;s hiring.
            </h1>
            <div className="rise flex flex-col gap-2 md:flex-row md:items-center md:gap-3.5" style={{ animationDelay: ".1s" }}>
              <button
                type="button"
                onClick={() => onAttach("resume")}
                className={`${button.main} group min-h-14 gap-[11px] rounded-2xl px-[26px] md:text-lg`}
              >
                <Paperclip {...ICON} className="transition-transform group-hover:scale-110 group-hover:-rotate-[18deg]" />
                Attach resume
              </button>
              <button type="button" onClick={() => onAttach("linkedin")} className={`${button.quiet} text-dim`}>
                Use a LinkedIn PDF
              </button>
            </div>
            <div className="-mx-3.5 flex flex-col">
              {STARTERS.map((starter, i) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => onStarter(starter)}
                  className="rise group flex min-h-12 items-center gap-3 rounded-[14px] px-3.5 py-2 text-left text-base leading-snug text-dim transition hover:bg-raise"
                  style={{ animationDelay: `${0.2 + i * 0.07}s` }}
                >
                  <span className="max-md:flex-1">{starter}</span>
                  <ChevronRight {...SMALL_ICON} className="shrink-0 text-faint transition-transform group-hover:translate-x-1" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4 pt-1 pb-5 md:gap-[22px] md:pt-0 md:pb-7">
            {/* A log is read out as messages are added to it. The reply being
                written is kept from it, so it is heard once, whole. */}
            <div role="log" className="contents">
              {shown.map((m) => {
                if (m.role === "user") return <Said key={m.id} text={m.text ?? ""} />;
                if (m.kind === "jobs" && m.jobs) {
                  return (
                    <div key={m.id} data-results={m.id}>
                      <JobResults
                        jobs={m.jobs}
                        openId={openId}
                        applied={applied}
                        onOpen={onOpenJob}
                        onRemoteOnly={
                          m.id === newestJobs?.id && !busy && actions.includes("remote-only")
                            ? () => onAction("remote-only")
                            : undefined
                        }
                      />
                    </div>
                  );
                }
                if (m.kind === "meme" && m.imageUrl) return <Meme key={m.id} message={m} />;
                return (
                  <div key={m.id} aria-hidden={m.id === "draft" || undefined} className="flex flex-col gap-3">
                    <div className={prose}>
                      <Markdown text={m.text ?? ""} streaming={m.id === "draft"} />
                    </div>
                    {m.cut && <p className="text-sm text-faint">My reply got cut off here.</p>}
                    {m.stopped && <p className="text-sm text-faint">You stopped this reply.</p>}
                    {m.upload && (
                      <div className="rise flex flex-wrap gap-2.5">
                        {m.upload.signIn && <GoogleButton onClick={() => onAction("sign-in")} />}
                        <button
                          type="button"
                          className={m.upload.signIn ? button.outline : button.main}
                          onClick={() => onAttach("resume")}
                        >
                          <Paperclip {...SMALL_ICON} />
                          Attach another file
                        </button>
                        <button type="button" className={`${button.quiet} text-dim`} onClick={() => onAttach("linkedin")}>
                          Use a LinkedIn PDF
                        </button>
                      </div>
                    )}
                    {m.retry && !busy && (
                      <div className="rise flex">
                        <button type="button" className={button.outline} onClick={onRetry}>
                          <RotateCcw {...SMALL_ICON} />
                          Try again
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {busy && !draft && <Working steps={steps} reading={reading} afterFile={!!lastFromThem?.text?.startsWith(FILE_MARK)} />}
            {!busy && buttons.length > 0 && (
              <div className="rise flex flex-wrap gap-2.5">
                {buttons.map((action) =>
                  action === "sign-in" ? (
                    <GoogleButton key={action} onClick={() => onAction(action)} />
                  ) : (
                    <button
                      key={action}
                      type="button"
                      className={action === "remote-only" ? button.outline : button.main}
                      onClick={() => onAction(action)}
                    >
                      {action === "attach-resume" ? "Attach resume" : "Remote only"}
                    </button>
                  ),
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
