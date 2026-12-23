// The tiger and what seats it in the scene: a soft light behind, a shadow under
// its paws. It only breathes, until the leap (leap.ts).

import styles from "./hero.module.css";

const PHONE = "(max-width: 767.98px)";
const SIZES = "(max-width: 1023.98px) 72vw, 62vw";
const set = (format: "avif" | "webp") => `/hero/tiger-800.${format} 800w, /hero/tiger-1200.${format} 1200w`;

export default function TigerFigure() {
  return (
    // The box stays put; what is inside it moves. No z-index or transform here,
    // so the tiger can come in front of the words during the leap.
    <div className={`${styles.box} pointer-events-none absolute`}>
      <div className={styles.glow} aria-hidden />
      <div className={styles.shadow} aria-hidden />
      <div data-leap="tiger" className={`${styles.tiger} h-full w-full`}>
        <div className={`${styles.breathe} h-full w-full`}>
          <picture>
            {/* 800px is enough for a phone, whatever its pixel density. */}
            <source media={PHONE} type="image/avif" srcSet="/hero/tiger-800.avif" />
            <source media={PHONE} type="image/webp" srcSet="/hero/tiger-800.webp" />
            <source type="image/avif" srcSet={set("avif")} sizes={SIZES} />
            <source type="image/webp" srcSet={set("webp")} sizes={SIZES} />
            {/* next/image would re-encode on every new width; these are made once. */}
            <img
              src="/hero/tiger-800.webp"
              alt="A woodcut-style tiger, crouched and snarling"
              width={800}
              height={800}
              fetchPriority="high"
              className="h-full w-full object-contain"
            />
          </picture>
        </div>
      </div>
    </div>
  );
}
