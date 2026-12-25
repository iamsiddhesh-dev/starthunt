"use client";

// The chat's screen: the icon strip or phone bar, the thread, grass along the
// bottom, and whatever is opened over it.
//
// Nothing here is transformed: the job panel and the dialogs are fixed to the
// window, which a transformed ancestor would break.

import { useCallback, useEffect, useRef, useState } from "react";
import ConversationPanel from "@/components/chat/ConversationPanel";
import { Wordmark } from "@/components/Wordmark";
import { chatToReturnTo, forgetReturnChat, hasPendingRetry, rememberChat } from "@/lib/account/googleSignIn";
import AccountPanel from "./AccountPanel";
import { DeleteAccountDialog } from "./DeleteAccountDialog";
import { fits, readArrival, withoutArrival, type Arrival } from "./arrival";
import { NewChatDialog } from "./NewChatDialog";
import { Drawer, HomeLink, IconStrip, PhoneBar } from "./Sidebar";
import { SignOutDialog } from "./SignOutDialog";
import { useAccount } from "./useAccount";

type Over = "menu" | "account" | "new-chat" | "delete" | "sign-out" | null;

export default function HuntChatFrame({ onBack }: { onBack: () => void }) {
  const { account, busy, signIn, signOut } = useAccount();
  // On the way back to Google the account panel says so.
  const [over, setOver] = useState<Over>(() => (hasPendingRetry() ? "account" : null));
  // Null until the chat has loaded: no blossoms over one that is still opening.
  const [empty, setEmpty] = useState<boolean | null>(null);
  // What brought them here, and the chat they left for Google from. Read once:
  // this file only runs in the browser.
  const [arrival, setArrival] = useState<Arrival | null>(() => readArrival(window.location.search));
  const [returnTo] = useState(chatToReturnTo);
  const [emailOn, setEmailOn] = useState(false);

  useEffect(() => {
    // A tick later: Next takes over the history calls after this first effect,
    // and only then hears of the change.
    const timer = setTimeout(() => {
      if (hasPendingRetry()) return;
      forgetReturnChat();
      const { pathname, search, hash } = window.location;
      const clean = withoutArrival(search);
      if (clean !== search || hash) window.history.replaceState(null, "", pathname + clean);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // Which thread the panel should open. Null resumes the most recent one, which
  // is what a normal mount wants.
  const [openId, setOpenId] = useState<string | null>(null);
  // Which thread the panel is actually in, reported back as it changes. A ref
  // because the panel reports during its own mount, and holding it in state
  // would hand it a new prop and run its load twice. The copy in state is for
  // the drawer, taken when it opens.
  const activeIdRef = useRef<string | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);

  const startNewChat = useCallback(async () => {
    const res = await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Null when nothing has been typed yet: there is nothing to retire.
      body: JSON.stringify({ archiveId: activeIdRef.current }),
    });
    if (!res.ok) throw new Error(`new chat failed: ${res.status}`);
    const { id } = (await res.json()) as { id: string };
    // Set before the remount so the panel's own report cannot race it.
    activeIdRef.current = id;
    setEmpty(true);
    setOpenId(id);
  }, []);

  const openThread = useCallback((id: string) => {
    activeIdRef.current = id;
    setOpenId(id);
  }, []);

  const openMenu = () => {
    setCurrentId(activeIdRef.current);
    setOver("menu");
  };
  // Nothing to confirm when nothing has been said.
  const askNewChat = () => setOver(empty === false ? "new-chat" : null);
  const close = () => setOver(null);

  async function goToGoogle() {
    setArrival(null);
    rememberChat(activeIdRef.current);
    if (await signIn()) return;
    setOver(null);
    setArrival("failed");
  }

  const notice =
    arrival && account && fits(arrival, account.signedIn)
      ? {
          arrival,
          name: account.displayName ?? account.email,
          busy,
          onClose: () => setArrival(null),
          onSignIn: () => void goToGoogle(),
        }
      : null;

  return (
    <div className="flex h-dvh w-full flex-col overflow-clip bg-ink text-base leading-normal text-bone md:flex-row">
      <IconStrip account={account} onMenu={openMenu} onNewChat={askNewChat} onAccount={() => setOver("account")} />
      <PhoneBar onMenu={openMenu} onNewChat={askNewChat} onHome={onBack} />

      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The wind is on the outer box, growing and lying down on the picture. */}
        <div className="grass-wind pointer-events-none absolute bottom-0 left-0 h-[90px] w-full md:-left-[72px] md:h-[150px] md:w-[calc(100%+72px)]">
          <picture className="block h-full">
            <source media="(max-width: 767.98px)" srcSet="/chat/edge-phone.svg" />
            <img
              src="/chat/edge-desktop.svg"
              alt=""
              className={`grass-edge h-full w-full object-cover object-bottom ${empty === false ? "grass-low" : ""}`}
            />
          </picture>
        </div>
        {empty && (
          <div
            // On a short, narrow screen the headline rises into their corner.
            className="bloom pointer-events-none absolute -right-3.5 top-3.5 h-[102px] w-[150px] opacity-50 md:right-9 md:top-7 md:h-[150px] md:w-[220px] [@media(max-width:1199px)_and_(max-height:779px)]:hidden"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/chat/blossoms.svg" alt="" className="bloom-breathe h-full w-full" />
          </div>
        )}
        <header className="hidden h-[76px] shrink-0 items-center pl-3 md:flex">
          <HomeLink onHome={onBack} className="flex min-h-11 items-center">
            <Wordmark />
          </HomeLink>
        </header>

        <ConversationPanel
          // Remounted per thread: a key change resets the messages, the box and
          // the load in one move.
          key={openId ?? "latest"}
          conversationId={openId}
          returnTo={returnTo}
          notice={notice}
          onSend={() => setArrival(null)}
          guest={!account?.signedIn}
          onConversationChange={(id) => {
            activeIdRef.current = id;
          }}
          onEmptyChange={setEmpty}
          onSignIn={() => void goToGoogle()}
        />
      </main>

      {over === "menu" && (
        <Drawer
          account={account}
          currentId={currentId}
          onClose={close}
          onNewChat={askNewChat}
          onAccount={() => setOver("account")}
          onOpenThread={openThread}
        />
      )}
      {over === "account" && (
        <AccountPanel
          account={account}
          busy={busy}
          onSignIn={() => void goToGoogle()}
          onSignOut={(on) => {
            setEmailOn(on);
            setOver("sign-out");
          }}
          onDelete={() => setOver("delete")}
          onClose={close}
        />
      )}
      {over === "new-chat" && <NewChatDialog onConfirm={startNewChat} onClose={close} />}
      {over === "delete" && <DeleteAccountDialog onClose={close} />}
      {over === "sign-out" && <SignOutDialog emailOn={emailOn} onConfirm={signOut} onClose={close} />}
    </div>
  );
}
