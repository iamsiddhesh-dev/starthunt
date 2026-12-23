"use client";

// Confirmation for "New chat". The thread is only archived: it stays in the past
// chats for 30 days (scripts/sweep-conversations.ts). The stop remains because
// starting over should not happen on a stray click.
//
// Focus lands on Cancel, so a stray Enter does not complete it.

import { useState } from "react";
import { button, useOverlay } from "@/components/chat/ui";
import Dialog from "./Dialog";

export function NewChatDialog({
  onConfirm,
  onClose,
}: {
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useOverlay(onClose, busy);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      console.error("[chat] could not start a new chat:", err);
      setError("Couldn't start a new chat. Your current one is untouched.");
      setBusy(false);
    }
  }

  return (
    <Dialog title="Start a new chat?" onClose={onClose} locked={busy}>
      <p className="text-base leading-relaxed text-pretty">
        Your resume, saved jobs and applications stay. I&apos;ll still know who you are.
      </p>
      <p className="text-base leading-relaxed text-pretty text-dim">
        This chat moves to past chats, where you can reopen it for 30 days.
      </p>

      {error && (
        <p role="alert" className="text-base text-alert">
          {error}
        </p>
      )}

      <div className="mt-2 flex flex-col-reverse gap-2 md:flex-row md:justify-end">
        <button ref={cancelRef} type="button" onClick={onClose} disabled={busy} className={button.quiet}>
          Cancel
        </button>
        <button type="button" onClick={confirm} disabled={busy} className={button.main}>
          {busy ? "Starting" : "Start new chat"}
        </button>
      </div>
    </Dialog>
  );
}
