// The first screen. It is pictures and CSS: one layout per width, chosen by
// media queries, so the server sends the right one. The grass, petals and the
// tiger's breathing are CSS animations; no script runs until the tap.

import type { Ref } from "react";
import { Wordmark } from "@/components/Wordmark";
import { hash } from "@/lib/anim/hash";
import { PAGES } from "@/lib/site";
import DevourHeadline from "./DevourHeadline";
import TigerFigure from "./TigerFigure";
import styles from "./hero.module.css";

const PETAL = "M0 0C-5.2-3.6-7.6-10.4-3.6-14.6L0-12.4L3.6-14.6C7.6-10.4 5.2-3.6 0 0Z";

// Blossom petals, falling. Phones show the first six. Each starts part of the
// way down, where it also stays for someone who asked for less motion.
const PETALS = Array.from({ length: 12 }, (_, i) => {
  const [h1, h2, h3, h4, h5, h6] = [1, 2, 3, 4, 5, 6].map((k) => hash(i * 9 + k));
  const y = (0.06 + h4 * 0.76) * 100;
  const seconds = 13 + h2 * 13;
  return {
    x: `${(((i + h3) / 12) * 100).toFixed(2)}%`,
    y: y.toFixed(2),
    size: (7 + h1 * 13).toFixed(1),
    turn: (h2 * 360).toFixed(1),
    opacity: (0.16 + h1 * 0.4).toFixed(2),
    seconds: seconds.toFixed(2),
    // The fall runs from 12vh above the screen to 12vh below it.
    delay: (-((y + 12) / 124) * seconds).toFixed(2),
    drift: ((h5 - 0.5) * 260).toFixed(0),
    spin: ((h6 - 0.5) * 900).toFixed(0),
  };
});

function Rings() {
  return (
    <div className={`${styles.box} pointer-events-none absolute`} aria-hidden>
      <picture>
        <source media="(max-width: 767.98px)" srcSet="/hero/rings-phone.svg" />
        <source media="(max-width: 1023.98px)" srcSet="/hero/rings-tablet.svg" />
        <img src="/hero/rings-desktop.svg" alt="" className={styles.rings} />
      </picture>
    </div>
  );
}

export default function HeroStage({
  ref,
  onIgnite,
  onIntent,
}: {
  ref: Ref<HTMLDivElement>;
  onIgnite: () => void;
  onIntent: () => void;
}) {
  return (
    <div ref={ref} className={`${styles.hero} relative h-dvh w-full overflow-hidden bg-ink`}>
      <div className={styles.plate} aria-hidden />
      <Rings />
      <div className={`${styles.grass} ${styles.grassBack}`} aria-hidden />
      <TigerFigure />

      {/* Keeps the words readable over the artwork. */}
      <div className={styles.scrim} aria-hidden />

      <div className={`${styles.grass} ${styles.grassFront} z-20`} aria-hidden />
      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden>
        {PETALS.map((p, i) => (
          <div
            key={i}
            className={`${styles.petal} ${i >= 6 ? "max-md:hidden" : ""}`}
            style={
              {
                left: p.x,
                top: `${p.y}%`,
                animationDuration: `${p.seconds}s`,
                animationDelay: `${p.delay}s`,
                "--y": `${p.y}vh`,
                "--drift": `${p.drift}px`,
                "--spin": `${p.spin}deg`,
              } as React.CSSProperties
            }
          >
            <svg
              width={p.size}
              height={p.size}
              viewBox="-9 -16 18 18"
              className="block"
              style={{ transform: `rotate(${p.turn}deg)`, opacity: p.opacity }}
            >
              <path d={PETAL} fill="var(--color-bone)" />
            </svg>
          </div>
        ))}
      </div>

      <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-4 px-7 pb-[16vh] md:inset-y-0 md:right-auto md:w-full md:justify-center md:gap-6 md:px-[10vw] md:pb-0 lg:px-[12vw]">
        <div className={styles.soft}>
          <Wordmark className="text-[18px] text-bone md:text-[20px]" />
        </div>

        <DevourHeadline onClick={onIgnite} onIntent={onIntent} />

        <p className={`${styles.soft} max-w-[280px] font-body text-base leading-relaxed text-[#bbb8b0] lg:max-w-sm`}>
          Your hiring-consultant agent for early-stage startup roles.
        </p>
        <p className={`${styles.soft} font-body text-sm text-[#96938c]`}>
          <span className="md:hidden">Tap</span>
          <span className="max-md:hidden">Click</span> to begin
        </p>
      </div>

      {/* Quiet ways to the pages about the site. A tap on one is only a link:
          the leap starts from the headline. */}
      <nav
        aria-label="More"
        className={`${styles.soft} absolute bottom-[58px] left-7 z-30 flex gap-6 font-body text-base md:bottom-16 md:left-[10vw] md:gap-7 lg:left-[12vw]`}
        style={{ textShadow: "0 0 3px #07070a, 0 0 8px #07070a, 0 0 16px #07070a" }}
      >
        {PAGES.map(({ href, name }) => (
          <a key={href} href={href} className="flex min-h-11 items-center text-bone">
            {name}
          </a>
        ))}
      </nav>

      <svg
        data-leap="wave"
        aria-hidden
        className={`${styles.wave} pointer-events-none absolute z-20`}
        width="140"
        height="70"
        viewBox="-70 -35 140 70"
        overflow="visible"
      >
        <ellipse rx="60" ry="25" fill="none" stroke="var(--color-bone)" strokeWidth="2" />
      </svg>

      <div className={styles.vignette} aria-hidden />
    </div>
  );
}
