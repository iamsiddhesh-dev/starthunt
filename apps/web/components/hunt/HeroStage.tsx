// The first screen. It is all still pictures and CSS: one layout per width, chosen
// by media queries, so the server sends the right one and nothing is measured or
// moved by script until the tap.

import type { Ref } from "react";
import { hash } from "@/lib/anim/hash";
import DevourHeadline from "./DevourHeadline";
import TigerFigure from "./TigerFigure";
import styles from "./hero.module.css";

const PETAL = "M0 0C-5.2-3.6-7.6-10.4-3.6-14.6L0-12.4L3.6-14.6C7.6-10.4 5.2-3.6 0 0Z";

// Blossom petals, caught mid-fall. Phones show the first six.
const PETALS = Array.from({ length: 12 }, (_, i) => {
  const [h1, h2, h3, h4] = [1, 2, 3, 4].map((k) => hash(i * 9 + k));
  return {
    x: `${(((i + h3) / 12) * 100).toFixed(2)}%`,
    y: `${((0.06 + h4 * 0.76) * 100).toFixed(2)}%`,
    scale: ((7 + h1 * 13) / 18).toFixed(2),
    turn: (h2 * 360).toFixed(1),
    opacity: (0.16 + h1 * 0.4).toFixed(2),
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
      <svg className="pointer-events-none absolute inset-0 z-20 h-full w-full" aria-hidden>
        {PETALS.map((p, i) => (
          <svg key={i} x={p.x} y={p.y} overflow="visible" className={i >= 6 ? "max-md:hidden" : undefined}>
            <path d={PETAL} fill="var(--color-bone)" opacity={p.opacity} transform={`rotate(${p.turn}) scale(${p.scale})`} />
          </svg>
        ))}
      </svg>

      <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-4 px-7 pb-[16vh] md:inset-y-0 md:right-auto md:w-full md:justify-center md:gap-6 md:px-[10vw] md:pb-0 lg:px-[12vw]">
        <div className={`${styles.soft} flex items-center gap-[9px]`}>
          <span className="inline-block h-2 w-2 rounded-full bg-seal" />
          <span className="font-hunt text-[18px] font-bold text-bone md:text-[20px]">startHunt</span>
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
