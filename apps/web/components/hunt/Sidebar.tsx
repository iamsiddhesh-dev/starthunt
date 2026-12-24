"use client";

// Getting around the chat: a thin strip of icons on a wide screen, a bar along
// the top on a phone, and the drawer both of them open with the past chats.

import { Menu, Plus, User, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { button, ICON, SMALL_ICON, useOverlay } from "@/components/chat/ui";
import { Wordmark } from "@/components/Wordmark";
import { ago, listed } from "@/components/chat/words";
import type { Account } from "./useAccount";

interface NavProps {
  account: Account | null;
  onMenu: () => void;
  onNewChat: () => void;
}

export function Avatar({ account }: { account: Account | null }) {
  const circle = "flex h-[34px] w-[34px] shrink-0 items-center justify-center overflow-hidden rounded-full";
  if (!account?.signedIn) {
    return (
      <span className={`${circle} border border-bone/40`}>
        <User {...SMALL_ICON} />
      </span>
    );
  }
  if (account.avatarUrl) {
    return (
      <span className={circle}>
        {/* A 34px picture on an arbitrary Google host: not worth a loader. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={account.avatarUrl} alt="" className="h-full w-full object-cover" />
      </span>
    );
  }
  return (
    <span className={`${circle} bg-bone font-hunt text-base font-bold text-ink`}>
      {(account.displayName ?? account.email ?? "?").charAt(0).toUpperCase()}
    </span>
  );
}

export function IconStrip({ account, onMenu, onNewChat, onAccount }: NavProps & { onAccount: () => void }) {
  return (
    <nav aria-label="Main" className="relative z-10 hidden w-[72px] shrink-0 flex-col items-center gap-1.5 py-4 md:flex">
      <button type="button" aria-label="Open past chats" onClick={onMenu} className={button.icon}>
        <Menu {...ICON} />
      </button>
      <button type="button" aria-label="New chat" onClick={onNewChat} className={button.icon}>
        <Plus {...ICON} />
      </button>
      <span className="flex-1" />
      <button type="button" aria-label="Account" onClick={onAccount} className={`${button.icon} rounded-full`}>
        <Avatar account={account} />
      </button>
    </nav>
  );
}

/** A real link to the first screen, followed without loading a page. */
export function HomeLink({ onHome, className, children }: { onHome: () => void; className: string; children: React.ReactNode }) {
  return (
    <Link
      href="/"
      prefetch={false}
      aria-label="startHunt, back to the first screen"
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onHome();
      }}
    >
      {children}
    </Link>
  );
}

export function PhoneBar({ onMenu, onNewChat, onHome }: Omit<NavProps, "account"> & { onHome: () => void }) {
  return (
    <header className="relative flex h-[60px] shrink-0 items-center justify-between px-2 md:hidden">
      <button type="button" aria-label="Open menu" onClick={onMenu} className={button.icon}>
        <Menu {...ICON} />
      </button>
      <HomeLink onHome={onHome} className="flex min-h-11 items-center px-2">
        <Wordmark className="text-lg" />
      </HomeLink>
      <button type="button" aria-label="New chat" onClick={onNewChat} className={button.icon}>
        <Plus {...ICON} />
      </button>
    </header>
  );
}

interface ThreadRow {
  id: string;
  title: string | null;
  updatedAt: string;
  archivedAt?: string;
}

export function Drawer({
  account,
  currentId,
  onClose,
  onNewChat,
  onAccount,
  onOpenThread,
}: {
  account: Account | null;
  currentId: string | null;
  onClose: () => void;
  onNewChat: () => void;
  onAccount: () => void;
  onOpenThread: (id: string) => void;
}) {
  const [threads, setThreads] = useState<ThreadRow[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const closeRef = useOverlay(onClose);
  const rows = threads && listed(threads, currentId);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/usage", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: { threads: { live: ThreadRow[]; archived: ThreadRow[] } }) => {
        if (!cancelled) setThreads([...body.threads.live, ...body.threads.archived]);
      })
      .catch((err) => {
        console.error("[menu] could not load past chats:", err);
        if (!cancelled) setProblem("Couldn't load your past chats just now.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // A past chat is brought back before it is opened (PATCH), so it is listed
  // with the others again.
  async function open(thread: ThreadRow) {
    if (thread.id === currentId) return onClose();
    setOpening(thread.id);
    setProblem(null);
    try {
      if (thread.archivedAt) {
        const res = await fetch(`/api/conversations/${thread.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ archived: false }),
        });
        if (!res.ok) throw new Error(String(res.status));
      }
      onOpenThread(thread.id);
      onClose();
    } catch (err) {
      console.error("[menu] could not reopen a chat:", err);
      setProblem("Couldn't reopen that chat.");
      setOpening(null);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-40 flex">
      <nav className="drawer-in relative z-10 flex h-full w-[min(304px,calc(100%-48px))] flex-col gap-3.5 border-r border-bone/13 bg-side px-3 py-3.5">
        <div className="flex items-center justify-between pl-3.5">
          <Wordmark />
          <button ref={closeRef} type="button" aria-label="Close menu" onClick={onClose} className={button.icon}>
            <X {...ICON} />
          </button>
        </div>
        <button type="button" onClick={onNewChat} className={`${button.outline} w-full justify-start px-3.5`}>
          <Plus {...SMALL_ICON} />
          New chat
        </button>

        <div className="no-bar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {rows?.map((thread, i) => {
            const current = thread.id === currentId;
            return (
              <button
                key={thread.id}
                type="button"
                aria-current={current || undefined}
                disabled={opening !== null}
                onClick={() => open(thread)}
                className={`rise flex min-h-[46px] shrink-0 items-center gap-2.5 rounded-xl px-3.5 text-left text-base ${
                  current ? "bg-raise text-bone" : "text-dim hover:bg-raise"
                }`}
                style={{ animationDelay: `${0.08 + Math.min(i, 8) * 0.04}s` }}
              >
                <span className="min-w-0 flex-1 truncate">{thread.name}</span>
                <span className="text-sm text-faint">{current ? "Now" : ago(thread.archivedAt ?? thread.updatedAt)}</span>
              </button>
            );
          })}
          {rows && (
            <p className="mx-3.5 mt-2.5 text-sm leading-snug text-faint">
              {rows.length ? "Past chats are kept for 30 days." : "No chats yet. Past ones are kept for 30 days."}
            </p>
          )}
          {problem && (
            <p role="alert" className="mx-3.5 mt-2.5 text-sm text-alert">
              {problem}
            </p>
          )}
        </div>

        <button type="button" onClick={onAccount} className="flex min-h-14 items-center gap-3 rounded-xl px-3.5 text-left text-base hover:bg-raise">
          <Avatar account={account} />
          <span className="truncate">
            {account?.signedIn ? (account.displayName ?? account.email) : "Not signed in"}
          </span>
        </button>
      </nav>
      <button type="button" tabIndex={-1} aria-label="Close menu" onClick={onClose} className="veil absolute inset-0 bg-ink/70" />
    </div>
  );
}
