"use client";

// The parts of a long page, beside it. The list stays put while the page
// scrolls, a red marker slides to the part being read, and a click goes there.
// The links are plain anchors, so it all still works without this script.

import { useEffect, useRef, useState } from "react";

// A part counts as being read once its heading is this near the top.
const READING_LINE_PX = 140;

export default function Contents({ parts }: { parts: { id: string; title: string }[] }) {
  const [active, setActive] = useState(0);
  // Set by a click, so the part they chose stays marked even when the page is
  // too short to bring it to the top. Their own scrolling lets go of it.
  const chosen = useRef(false);

  useEffect(() => {
    const read = () => {
      if (chosen.current) return;
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      let now = 0;
      parts.forEach(({ id }, i) => {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        if (top !== undefined && top <= READING_LINE_PX) now = i;
      });
      setActive(atEnd ? parts.length - 1 : now);
    };
    const letGo = () => {
      chosen.current = false;
    };
    const theirOwn = ["wheel", "touchstart", "keydown", "mousedown"] as const;
    window.addEventListener("scroll", read, { passive: true });
    for (const type of theirOwn) window.addEventListener(type, letGo, { passive: true });
    // Opened at a part, by its address.
    const first = requestAnimationFrame(() => {
      const at = parts.findIndex(({ id }) => `#${id}` === window.location.hash);
      if (at < 0) return read();
      chosen.current = true;
      setActive(at);
    });
    return () => {
      cancelAnimationFrame(first);
      window.removeEventListener("scroll", read);
      for (const type of theirOwn) window.removeEventListener(type, letGo);
    };
  }, [parts]);

  return (
    <nav aria-label="On this page" className="sticky top-8 hidden max-h-[calc(100dvh-4rem)] self-start overflow-y-auto md:block">
      <div className="relative flex flex-col border-l border-bone/13">
        {/* One marker for the whole list, so it travels from part to part. */}
        <span
          aria-hidden
          className="absolute -left-px top-0 h-11 w-0.5 rounded-full bg-seal transition-transform duration-500 ease-out-soft"
          style={{ transform: `translateY(${active * 100}%)` }}
        />
        {parts.map(({ id, title }, i) => (
          <a
            key={id}
            href={`#${id}`}
            aria-current={i === active ? "location" : undefined}
            onClick={() => {
              chosen.current = true;
              setActive(i);
            }}
            // Padding, not a shift: a shifted link overflows and brings a scrollbar.
            className={`flex h-11 shrink-0 items-center transition-[color,padding] duration-300 ease-out-soft hover:pl-5 hover:text-white ${
              i === active ? "pl-5 text-bone" : "pl-4 text-dim"
            }`}
          >
            {title}
          </a>
        ))}
      </div>
    </nav>
  );
}
