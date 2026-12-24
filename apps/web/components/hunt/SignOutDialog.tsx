"use client";

// Asks before signing out, and says when it did not happen. Focus starts on
// staying, so a stray Enter or Escape changes nothing.

import { useState } from "react";
import { button, useOverlay } from "@/components/chat/ui";
import Dialog from "./Dialog";

export function SignOutDialog({
  emailOn,
  onConfirm,
  onClose,
}: {
  /** The daily email goes on after signing out, which they should know. */
  emailOn: boolean;
  /** False when they are still signed in. */
  onConfirm: () => Promise<boolean>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const stayRef = useOverlay(onClose, busy);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    if (await onConfirm()) return;
    setFailed(true);
    setBusy(false);
  }

  return (
    <Dialog title="Sign out?" onClose={onClose} locked={busy}>
      <p className="text-base leading-relaxed text-pretty">
        Your chats, resume and applications stay on your account. They&apos;ll be here when you sign in again.
      </p>
      {emailOn && (
        <p className="text-base leading-relaxed text-pretty text-dim">The daily email keeps coming while it&apos;s on.</p>
      )}

      {failed && (
        <p role="alert" className="text-base text-alert">
          Couldn&apos;t sign you out, so you&apos;re still signed in. Check your connection and try again.
        </p>
      )}

      <div className="mt-2 flex flex-col-reverse gap-2 md:flex-row md:justify-end">
        <button ref={stayRef} type="button" onClick={onClose} disabled={busy} className={button.quiet}>
          Stay signed in
        </button>
        <button type="button" onClick={confirm} disabled={busy} className={button.main}>
          {busy ? "Signing out" : "Sign out"}
        </button>
      </div>
    </Dialog>
  );
}
