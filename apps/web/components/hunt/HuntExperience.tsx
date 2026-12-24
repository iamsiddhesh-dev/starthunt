"use client";

// The first screen, the leap, and the chat behind it. The chat's code is not
// part of the first load: it is fetched when the page is idle, or as soon as
// they reach for the headline, and the ink stays up until it has arrived.

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/events";
import HeroStage from "./HeroStage";
import InkWipe, { type Ink } from "./InkWipe";
import { INK, playLeap } from "./leap";

const loadChat = () => import("./HuntChatFrame");
type ChatFrame = Awaited<ReturnType<typeof loadChat>>["default"];

// A failure here is tried again at the tap, which reports it.
const prefetch = () => void loadChat().catch(() => {});

export default function HuntExperience() {
  const heroRef = useRef<HTMLDivElement>(null);
  const leapingRef = useRef(false);
  const [Chat, setChat] = useState<{ Frame: ChatFrame } | null>(null);
  const [ink, setInk] = useState<Ink | null>(null);

  useEffect(() => {
    track("home_viewed");
  }, []);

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
      track("chat_opened");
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

  function back() {
    leapingRef.current = false;
    setChat(null);
    setInk(null);
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-ink">
      {Chat ? (
        <Chat.Frame onBack={back} />
      ) : (
        <HeroStage ref={heroRef} onIgnite={ignite} onIntent={prefetch} />
      )}
      {ink && <InkWipe ink={ink} />}
    </div>
  );
}
