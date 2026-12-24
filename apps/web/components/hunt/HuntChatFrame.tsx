"use client";

// The chat's screen: the icon strip or phone bar, the thread, grass along the
// bottom, and whatever is opened over it.
//
// Nothing here is transformed: the job panel and the dialogs are fixed to the
// window, which a transformed ancestor would break.

import { useCallback, useRef, useState } from "react";
import ConversationPanel from "@/components/chat/ConversationPanel";
import { Wordmark } from "@/components/chat/ui";
import AccountPanel from "./AccountPanel";
import { DeleteAccountDialog } from "./DeleteAccountDialog";
import { NewChatDialog } from "./NewChatDialog";
import { Drawer, IconStrip, PhoneBar } from "./Sidebar";
import { useAccount } from "./useAccount";

type Over = "menu" | "account" | "new-chat" | "delete" | null;

export default function HuntChatFrame({ onBack }: { onBack: () => void }) {
  const { account, busy, signIn, signOut } = useAccount();
  const [over, setOver] = useState<Over>(null);
  const [empty, setEmpty] = useState(true);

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
  const askNewChat = () => setOver(empty ? null : "new-chat");
  const close = () => setOver(null);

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
              className={`grass-edge h-full w-full object-cover object-bottom ${empty ? "" : "grass-low"}`}
            />
          </picture>
        </div>
        {empty && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src="/chat/blossoms.svg"
            alt=""
            // On a short, narrow screen the headline rises into their corner.
            className="bloom pointer-events-none absolute -right-3.5 top-3.5 h-[102px] w-[150px] opacity-50 md:right-9 md:top-7 md:h-[150px] md:w-[220px] [@media(max-width:1199px)_and_(max-height:779px)]:hidden"
          />
        )}
        <header className="hidden h-[76px] shrink-0 items-center pl-3 md:flex">
          <button type="button" aria-label="startHunt, back to the first screen" onClick={onBack} className="min-h-11">
            <Wordmark />
          </button>
        </header>

        <ConversationPanel
          // Remounted per thread: a key change resets the messages, the box and
          // the load in one move.
          key={openId ?? "latest"}
          conversationId={openId}
          guest={!account?.signedIn}
          onConversationChange={(id) => {
            activeIdRef.current = id;
          }}
          onEmptyChange={setEmpty}
          onSignIn={() => void signIn()}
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
          onSignIn={(mode) => void signIn(mode)}
          onSignOut={() => void signOut()}
          onDelete={() => setOver("delete")}
          onClose={close}
        />
      )}
      {over === "new-chat" && <NewChatDialog onConfirm={startNewChat} onClose={close} />}
      {over === "delete" && <DeleteAccountDialog onClose={close} />}
    </div>
  );
}
