"use client";

// Plays each part of the page as it comes on screen, and again when it is left
// and come back to. Without this script, or with "reduce motion", every part
// simply shows. The count of open roles runs up once its part plays.

import { useEffect } from "react";

const SHOWING = 0.15;

function countUp(part: Element) {
  const number = part.querySelector<HTMLElement>("[data-count]");
  if (!number) return;
  const to = Number(number.dataset.count);
  const from = performance.now() + 350;
  const tick = (now: number) => {
    const done = Math.min(1, Math.max(0, (now - from) / 1100));
    number.textContent = Math.round(to * (1 - (1 - done) ** 3)).toLocaleString("en-US");
    if (done < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export default function Scenes({ play, wait }: { play: string; wait: string }) {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seen = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting, intersectionRatio } of entries) {
          const list = target.classList;
          if (!isIntersecting) {
            list.remove(play);
            list.add(wait);
          } else if (intersectionRatio >= SHOWING && !list.contains(play)) {
            list.remove(wait);
            list.add(play);
            countUp(target);
          }
        }
      },
      { threshold: [0, SHOWING] },
    );
    for (const part of document.querySelectorAll("[data-scene]")) seen.observe(part);
    return () => seen.disconnect();
  }, [play, wait]);
  return null;
}
