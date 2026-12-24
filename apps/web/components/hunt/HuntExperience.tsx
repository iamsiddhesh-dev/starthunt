"use client";

// The first screen at "/", the leap, and the chat at "/chat". One component for
// both, so the leap swaps them without loading a page. The chat's code is not
// part of the first load: it is fetched when the page is idle, or as soon as
// they reach for the headline, and the ink stays up until it has arrived.

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import ChatOpening from "@/components/ChatOpening";
import { Wordmark } from "@/components/Wordmark";
import { track } from "@/lib/events";
import { CHAT_TITLE, SITE_TITLE } from "@/lib/site";
import HeroStage from "./HeroStage";
import InkWipe, { type Ink } from "./InkWipe";
import { INK, playLeap } from "./leap";

const loadChat = () => import("./HuntChatFrame");
type ChatFrame = Awaited<ReturnType<typeof loadChat>>["default"];

// A failure here is tried again at the tap, which reports it.
const prefetch = () => void loadChat().catch(() => {});

// Changes the address without loading anything; usePathname follows it.
const go = (path: "/" | "/chat") => window.history.pushState(null, "", path);

export default function HuntExperience() {
  const onChat = usePathname() === "/chat";
  const heroRef = useRef<HTMLDivElement>(null);
  const leapingRef = useRef(false);
  const sawHomeRef = useRef(false);
  const [Chat, setChat] = useState<{ Frame: ChatFrame } | null>(null);
  const [ink, setInk] = useState<Ink | null>(null);
  const chatShown = onChat && !!Chat;

  useEffect(() => {
    // Back at the first screen, it can be left again.
    if (onChat) return;
    leapingRef.current = false;
    if (sawHomeRef.current) return;
    sawHomeRef.current = true;
    track("home_viewed");
  }, [onChat]);

  useEffect(() => {
    if (chatShown) track("chat_opened");
  }, [chatShown]);

  // No page is loaded between the two, so the tab's title is changed here.
  useEffect(() => {
    document.title = onChat ? CHAT_TITLE : SITE_TITLE;
  }, [onChat]);

  // Straight to /chat, or forward to it again: no leap, only the chat.
  useEffect(() => {
    if (!onChat || Chat || leapingRef.current) return;
    let cancelled = false;
    loadChat().then(
      (mod) => !cancelled && setChat({ Frame: mod.default }),
      (err) => {
        console.error("[hero] could not load the chat:", err);
        // Not a reload, which could repeat for ever: the first screen tries again at the tap.
        window.location.assign("/");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [onChat, Chat]);

  useEffect(() => {
    let idle = 0;
    const whenQuiet = () => {
      // Safari has no requestIdleCallback.
      idle = window.requestIdleCallback ? window.requestIdleCallback(prefetch) : window.setTimeout(prefetch, 2_000);
    };
    if (document.readyState === "complete") whenQuiet();
    else window.addEventListener("load", whenQuiet, { once: true });
    return () => {
      window.removeEventListener("load", whenQuiet);
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, []);

  async function ignite() {
    if (leapingRef.current || !heroRef.current) return;
    leapingRef.current = true;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const chat = loadChat();
    const at = reducedMotion ? null : playLeap(heroRef.current);
    if (at) setInk({ ...at, revealing: false });
    const covered = new Promise((done) => setTimeout(done, at ? (INK.delay + INK.cover) * 1000 : 0));

    try {
      const [mod] = await Promise.all([chat, covered]);
      setChat({ Frame: mod.default });
      go("/chat");
    } catch (err) {
      // Usually a new deployment since the page was opened: only a reload helps.
      console.error("[hero] could not load the chat:", err);
      window.location.reload();
      return;
    }
    if (!at) return;
    setInk({ ...at, revealing: true });
    setTimeout(() => setInk(null), (INK.fadeDelay + INK.fade) * 1000);
  }

  function home() {
    setInk(null);
    go("/");
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-ink">
      {!onChat && <HeroStage ref={heroRef} onIgnite={ignite} onIntent={prefetch} />}
      {chatShown && <Chat.Frame onBack={home} />}
      {/* Straight to /chat, the server sends this while the chat's code loads. */}
      {onChat && !Chat && (
        // The space on the left is the icon strip's, so nothing moves when it comes.
        <div className="flex h-full flex-col text-bone md:pl-[72px]">
          <header className="flex h-[60px] shrink-0 items-center justify-center md:h-[76px] md:justify-start md:pl-3">
            <Wordmark className="text-lg md:text-xl" />
          </header>
          <main className="chat-col-box flex flex-1 flex-col justify-center pb-16 md:pb-20">
            <ChatOpening />
          </main>
        </div>
      )}
      {ink && <InkWipe ink={ink} />}
    </div>
  );
}
