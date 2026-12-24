"use client";

// The account: what is left of today, the daily email, their own API key, and
// the ways in and out. A card by the icon strip on a wide screen, a sheet on a
// phone.

import { X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { button, ICON, Rings, useOverlay } from "@/components/chat/ui";
import GoogleButton from "./GoogleButton";
import type { Account } from "./useAccount";

interface Quota {
  used: number;
  limit: number;
  exempt: boolean;
}

interface Usage {
  signedIn: boolean;
  byokAvailable: boolean;
  usage: { chat_turn: Quota; search: Quota };
  signedInLimits: { chat_turn: number; search: number };
  keys: { provider: string; last4: string }[];
}

function Meter({ label, quota }: { label: string; quota: Quota }) {
  const share = quota.exempt ? 0 : Math.min(100, quota.limit > 0 ? (quota.used / quota.limit) * 100 : 100);
  return (
    <div className="flex flex-col gap-[7px]">
      <div className="flex justify-between text-base">
        <span>{label}</span>
        <span className="text-dim">{quota.exempt ? "No limit" : `${quota.used} of ${quota.limit}`}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-sm bg-bone/14">
        <div className="fill-in h-1 bg-bone" style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

export default function AccountPanel({
  account,
  busy,
  onSignIn,
  onSignOut,
  onDelete,
  onClose,
}: {
  account: Account | null;
  busy: boolean;
  onSignIn: () => void;
  /** Asks first; told whether the daily email is on, to mention it. */
  onSignOut: (emailOn: boolean) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<Usage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Null until known, and for anyone who cannot have the email.
  const [digest, setDigest] = useState<boolean | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [saving, setSaving] = useState(false);
  const closeRef = useOverlay(onClose);

  const signedIn = account?.signedIn ?? false;
  const canSignIn = !!account?.authConfigured && !signedIn;

  const load = useCallback(
    () =>
      fetch("/api/usage", { credentials: "same-origin" })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
        .then((body: Usage) => setData(body))
        .catch((err) => {
          console.error("[account] could not load usage:", err);
          setProblem("Couldn't load your usage just now.");
        }),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    fetch("/api/digest", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { eligible: boolean; enabled: boolean } | null) => {
        if (!cancelled && body?.eligible) setDigest(body.enabled);
      })
      .catch(() => {
        // The panel goes without the switch.
      });
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  async function toggleDigest() {
    const next = !digest;
    setDigest(next);
    const res = await fetch("/api/digest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    // Back to what the server still has.
    if (!res?.ok) setDigest(!next);
  }

  async function changeKey(method: "PUT" | "DELETE", body: object) {
    setSaving(true);
    setProblem(null);
    try {
      const res = await fetch("/api/keys", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Couldn't save that key.");
      // The box never keeps holding a key once it is stored.
      setKeyInput("");
      await load();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Couldn't save that key.");
    } finally {
      setSaving(false);
    }
  }

  const name = signedIn ? (account?.displayName ?? account?.email ?? "Your account") : "Not signed in";
  const key = data?.keys[0];

  return (
    <div className="fixed inset-0 z-40">
      <button type="button" tabIndex={-1} aria-label="Close account" onClick={onClose} className="veil absolute inset-0 bg-ink/72 md:bg-ink/50" />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-name"
        className="panel-in absolute inset-x-0 bottom-0 flex max-h-[min(790px,calc(100%-32px))] flex-col rounded-t-[26px] border-t border-bone/22 bg-panel md:inset-x-auto md:bottom-4 md:left-20 md:w-[400px] md:animate-none md:rounded-[26px] md:border md:border-bone/13"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 pt-4 pr-2.5 pl-[22px] md:pt-5 md:pr-3.5 md:pl-[26px]">
          <div className="min-w-0 pt-[7px]">
            <h2 id="account-name" className="truncate font-hunt text-2xl leading-tight font-bold">
              {name}
            </h2>
            {signedIn && account?.email && <p className="mt-0.5 truncate text-base text-dim">{account.email}</p>}
          </div>
          <button ref={closeRef} type="button" aria-label="Close account" onClick={onClose} className={button.icon}>
            <X {...ICON} />
          </button>
        </div>

        <div className="no-bar flex min-h-0 flex-col gap-[22px] overflow-y-auto px-[22px] pt-4 pb-5 md:px-[26px] md:pb-[18px]">
          {canSignIn && (
            <div className="flex flex-col gap-3.5">
              <p className="text-base leading-normal text-pretty">
                Sign in to keep this chat on any device
                {data ? `, with ${data.signedInLimits.chat_turn} messages and ${data.signedInLimits.search} searches a day` : ""}.
              </p>
              {busy ? (
                <div role="status" className="flex min-h-[50px] items-center justify-center gap-3.5 rounded-xl border border-bone/28 text-base font-medium">
                  <Rings small />
                  <span>Opening Google</span>
                </div>
              ) : (
                <GoogleButton onClick={onSignIn} wide />
              )}
              <p className="text-sm leading-snug text-pretty text-dim">
                {busy
                  ? "You'll come straight back to this chat."
                  : "New or returning, it is the same button. Google shares your name, email and photo with us."}
              </p>
            </div>
          )}

          {data && (
            <div className="flex flex-col gap-3.5">
              <Meter label="Messages today" quota={data.usage.chat_turn} />
              <Meter label="Searches today" quota={data.usage.search} />
              <p className="text-sm text-faint">Resets at midnight UTC.</p>
            </div>
          )}

          {signedIn && digest !== null && (
            <button type="button" role="switch" aria-checked={digest} onClick={toggleDigest} className="flex min-h-12 items-center gap-3.5 text-left">
              <span className="flex flex-1 flex-col">
                <span className="text-base">Daily email</span>
                <span className="text-sm text-dim">New openings that match you</span>
              </span>
              <span className={`h-[27px] w-[46px] shrink-0 rounded-[14px] p-[3px] transition-colors ${digest ? "bg-bone" : "bg-bone/20"}`}>
                <span
                  className={`block h-[21px] w-[21px] rounded-full transition-transform ease-out-soft ${
                    digest ? "translate-x-[19px] bg-ink" : "bg-bone"
                  }`}
                />
              </span>
            </button>
          )}

          {signedIn && data?.byokAvailable && (
            <div className="flex flex-col gap-[9px]">
              <label htmlFor="own-key" className="text-base">
                Your own Groq key
              </label>
              {key ? (
                <div className="rise flex items-center justify-between gap-3 text-base text-dim">
                  <span>Saved, ending {key.last4}. The limits above are off.</span>
                  <button type="button" disabled={saving} onClick={() => changeKey("DELETE", { provider: key.provider })} className={`${button.quiet} px-1 text-dim`}>
                    Remove
                  </button>
                </div>
              ) : (
                <>
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (keyInput.trim()) void changeKey("PUT", { provider: "groq", apiKey: keyInput.trim() });
                    }}
                  >
                    <input
                      id="own-key"
                      type="password"
                      value={keyInput}
                      onChange={(e) => setKeyInput(e.target.value)}
                      placeholder="Paste it here"
                      autoComplete="off"
                      spellCheck={false}
                      className="h-[46px] min-w-0 flex-1 rounded-xl border border-bone/30 bg-ink px-3.5 text-base placeholder:text-faint"
                    />
                    <button type="submit" disabled={saving || !keyInput.trim()} className={button.outline}>
                      {saving ? "Saving" : "Save"}
                    </button>
                  </form>
                  <p className="text-sm leading-snug text-pretty text-dim">
                    Free at console.groq.com, no card, about a minute. With one, the limits above don&apos;t apply.
                  </p>
                </>
              )}
            </div>
          )}

          {problem && (
            <p role="alert" className="text-sm text-alert">
              {problem}
            </p>
          )}

          <div className="-mx-3 -mb-1.5 flex justify-between gap-2">
            {signedIn && (
              <button type="button" disabled={busy} onClick={() => onSignOut(digest === true)} className={`${button.quiet} px-3`}>
                Sign out
              </button>
            )}
            <button type="button" disabled={busy} onClick={onDelete} className={`${button.quiet} px-3 text-alert`}>
              Delete my data
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
