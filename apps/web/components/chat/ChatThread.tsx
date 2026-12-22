"use client";

import type { ChatAction } from "@starthunt/core";
import { useEffect, useRef } from "react";
import { loadMarkdown } from "./LazyMarkdown";
import MessageBubble from "./MessageBubble";
import type { ThreadState } from "./thread";
import TypingIndicator from "./TypingIndicator";

// Within this many pixels of the end counts as reading the newest message.
const AT_END_PX = 80;

const ACTION_LABELS: Record<ChatAction, string> = {
  "attach-resume": "attach resume",
  "remote-only": "remote only",
};

function Pill({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full bg-[var(--chat-field-bg,#3f3f46)] px-3.5 py-1.5 text-[13px] font-semibold text-zinc-100"
    >
      {label}
    </button>
  );
}

export default function ChatThread({
  thread,
  busy,
  sends,
  onRetry,
  onAction,
}: {
  thread: ThreadState;
  busy: boolean;
  /** Goes up when they send something. */
  sends: number;
  onRetry: () => void;
  onAction: (action: ChatAction) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  // Whether to keep the newest words in view. Off once they scroll up to read.
  const followRef = useRef(true);
  const { messages, draft, step, actions } = thread;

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
    // Words arrive many times a second, so they are followed without animation.
    const still = draft || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top: box.scrollHeight, behavior: still ? "auto" : "smooth" });
  }, [messages, draft, step, actions, busy, sends]);

  const offerRetry = !busy && messages.at(-1)?.retry;

  return (
    <div
      ref={boxRef}
      onScroll={(e) => {
        const box = e.currentTarget;
        // Only their own scrolling up turns following off: a smooth scroll on
        // its way down is also "not at the end".
        const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < AT_END_PX;
        if (atEnd) followRef.current = true;
      }}
      onWheel={(e) => {
        if (e.deltaY < 0) followRef.current = false;
      }}
      onTouchMove={() => {
        followRef.current = false;
      }}
      className="scroll-slim flex-1 overflow-y-auto overscroll-contain py-3"
    >
      {/* A log is read out as messages are added to it. The reply being written
          sits outside, so it is heard once, whole, and not word by word. */}
      <div role="log" className="space-y-2.5">
        {messages.map((m) => (
          <MessageBubble key={m.id} message={m} />
        ))}
      </div>
      {draft && (
        <div aria-hidden className="mt-2.5">
          <MessageBubble streaming message={{ id: "draft", role: "agent", kind: "text", text: draft }} />
        </div>
      )}
      {busy && !draft && (
        <div className="mt-2.5">
          <TypingIndicator step={step} />
        </div>
      )}
      {!busy && (offerRetry || actions.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-2 px-3">
          {offerRetry && <Pill label="try again" onClick={onRetry} />}
          {actions.map((action) => (
            <Pill key={action} label={ACTION_LABELS[action]} onClick={() => onAction(action)} />
          ))}
        </div>
      )}
    </div>
  );
}
