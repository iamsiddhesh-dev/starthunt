"use client";

// The line above the chat: what just happened, said once. It goes when closed or
// when they send something, and never takes the focus.

import { Paperclip, RotateCcw, X } from "lucide-react";
import { button, ICON, SMALL_ICON } from "@/components/chat/ui";
import type { Arrival } from "./arrival";
import GoogleButton from "./GoogleButton";

const SAYS: Record<Arrival, { title: string; note: string }> = {
  "signed-in": { title: "Signed in", note: "This chat is saved to your account." },
  "resume-kept": {
    title: "Signed in",
    note: "This chat moved to your account. I'm using the resume saved there, not the one you attached today.",
  },
  "not-moved": { title: "Signed in", note: "The chat from before you signed in couldn't be moved." },
  cancelled: { title: "You're not signed in", note: "You left Google before finishing. This chat is still here." },
  failed: { title: "Google sign-in didn't work", note: "Nothing was lost, this chat is still here." },
  "signed-out": { title: "You're signed out", note: "Your chats are safe on your account. Sign in to see them." },
};

export default function ArrivalLine({
  arrival,
  name,
  busy,
  onClose,
  onSignIn,
  onAttach,
}: {
  arrival: Arrival;
  /** Who is signed in, for the lines that say so. */
  name: string | null;
  busy: boolean;
  onClose: () => void;
  onSignIn: () => void;
  onAttach: () => void;
}) {
  const bad = arrival === "failed";
  const said = SAYS[arrival];
  const title = said.title === "Signed in" && name ? `Signed in as ${name}` : said.title;
  return (
    <div className="chat-col chat-col-box relative z-10 shrink-0 pb-3.5 max-md:px-3 md:pb-[22px]">
      <section
        role={bad ? "alert" : "status"}
        className={`rise flex items-start gap-3 rounded-[18px] border bg-panel py-3 pr-1 pl-4 md:items-center md:py-2.5 md:pr-1.5 md:pl-[18px] ${
          bad ? "border-alert/50" : "border-bone/16"
        }`}
      >
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 md:flex-row md:items-center md:gap-4">
          <div className="min-w-0 flex-1 pt-0.5 md:py-0.5">
            <p className="text-base leading-snug font-medium">{title}</p>
            <p className="mt-0.5 text-base leading-snug text-pretty text-dim">{said.note}</p>
          </div>
          {(arrival === "cancelled" || arrival === "signed-out") && <GoogleButton onClick={onSignIn} disabled={busy} />}
          {arrival === "failed" && (
            <button type="button" disabled={busy} onClick={onSignIn} className={button.outline}>
              <RotateCcw {...SMALL_ICON} />
              Try again
            </button>
          )}
          {arrival === "resume-kept" && (
            <button type="button" onClick={onAttach} className={button.outline}>
              <Paperclip {...SMALL_ICON} />
              Attach it again
            </button>
          )}
        </div>
        <button type="button" aria-label="Dismiss" onClick={onClose} className={button.icon}>
          <X {...ICON} />
        </button>
      </section>
    </div>
  );
}
