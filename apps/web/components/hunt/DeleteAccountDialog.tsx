"use client";

// Typed confirmation for the one irreversible action in the app.
//
// The phrase is not theatre. Everything else destructive here is recoverable —
// "new chat" only archives, a replaced resume only drops the previous file —
// and this is the single control that isn't, so it deliberately cannot be
// triggered by one stray click on a menu item sitting directly under "New chat".
// The server checks the same phrase (app/api/account/route.ts); this dialog is
// the affordance, not the gate.
//
// It lists what goes. The shared job catalog is not the user's data and stays.

import { useState } from "react";
import { forgetHasChat } from "@/components/chat/api";
import { button, useOverlay } from "@/components/chat/ui";
import Dialog from "./Dialog";

const CONFIRM_PHRASE = "delete everything";

export function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Escape closes, but never mid-delete: the request cannot be undone by then
  // and dismissing the dialog would hide what happened to it.
  const inputRef = useOverlay<HTMLInputElement>(onClose, busy);

  const armed = value.trim().toLowerCase() === CONFIRM_PHRASE;

  async function confirmDelete() {
    if (!armed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: value.trim() }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        // The route only returns a non-2xx when the transaction rolled back, so
        // the account really is still there and a retry is a sensible thing to
        // offer. Stay in the dialog and say so.
        setError(json?.error ?? "Couldn't delete the account. Nothing was removed.");
        setBusy(false);
        return;
      }

      // A hard navigation, not a router push: every route resolves identity
      // server-side, and the identity this page was built against no longer
      // exists. Anything short of a full load leaves stale server-rendered
      // state on screen for an account that is gone.
      forgetHasChat();
      window.location.href = "/";
    } catch (err) {
      console.error("[account] delete request failed:", err);
      setError("Couldn't reach the server. Nothing was deleted.");
      setBusy(false);
    }
  }

  return (
    <Dialog title="Delete everything?" onClose={onClose} locked={busy}>
      <p className="text-base leading-relaxed text-pretty">
        This removes your resume, chats, searches, drafts and saved applications. It can&apos;t be undone.
      </p>

      <div className="flex flex-col gap-2">
        <label htmlFor="delete-confirm" className="text-base text-dim">
          Type &quot;{CONFIRM_PHRASE}&quot; to confirm
        </label>
        <input
          id="delete-confirm"
          ref={inputRef}
          value={value}
          disabled={busy}
          autoComplete="off"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void confirmDelete();
          }}
          className="h-12 w-full rounded-xl border border-bone/35 bg-ink px-3.5 text-base disabled:opacity-50"
        />
      </div>

      {error && (
        <p role="alert" className="text-base text-alert">
          {error}
        </p>
      )}

      <div className="mt-2 flex flex-col-reverse gap-2 md:flex-row md:justify-end">
        <button type="button" onClick={onClose} disabled={busy} className={button.quiet}>
          Cancel
        </button>
        <button
          type="button"
          onClick={confirmDelete}
          // Off until the phrase matches, so the button that cannot be undone is
          // never one Tab and Enter away.
          disabled={!armed || busy}
          className={armed ? button.main : `${button.quiet} bg-raise text-faint disabled:opacity-100`}
        >
          {busy ? "Deleting" : "Delete everything"}
        </button>
      </div>
    </Dialog>
  );
}
