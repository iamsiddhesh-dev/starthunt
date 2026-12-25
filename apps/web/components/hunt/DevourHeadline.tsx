// "Let's start hunt", drawn letter by letter so the leap can eat it, with claw
// marks that draw themselves on hover.
//
// A link, not a button: a tap before the page's code has loaded still opens the
// chat, only without the leap.

import styles from "./hero.module.css";

const CLAWS = [
  { d: "M96 26C170 44 250 74 322 118", width: 1.4, opacity: 0.55 },
  { d: "M74 44C152 62 236 94 310 140", width: 2.6, opacity: 0.9 },
  { d: "M52 66C128 84 210 114 284 156", width: 1.1, opacity: 0.45 },
];

function letters(text: string) {
  return [...text].map((char, i) => (
    <span key={i} data-leap="letter" className="inline-block whitespace-pre">
      {char}
    </span>
  ));
}

export default function DevourHeadline({
  onClick,
  onIntent,
}: {
  onClick: () => void;
  /** They are about to tap: fetch what comes next. */
  onIntent: () => void;
}) {
  return (
    <h1 className="m-0 w-fit font-hunt" data-leap="headline">
      <a
        href="/chat"
        draggable={false}
        onClick={(e) => {
          // A new tab is the browser's to open.
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          onClick();
        }}
        onPointerEnter={onIntent}
        onPointerDown={onIntent}
        onFocus={onIntent}
        aria-label="Let's start hunt, begin"
        className={`${styles.headline} relative block cursor-pointer text-left text-bone outline-offset-8`}
      >
        <span className="block text-[clamp(1.15rem,5vw,1.5rem)] font-medium md:text-[clamp(1.3rem,2.6vw,1.8rem)] lg:text-[clamp(1.4rem,3vw,2.1rem)]">
          {letters("Let's start")}
        </span>
        <span className="-mt-1 block text-[clamp(3.6rem,19vw,5.4rem)] leading-[0.95] font-extrabold tracking-tight md:text-[clamp(4rem,10vw,6.4rem)] lg:text-[clamp(4.5rem,11vw,9rem)]">
          {letters("hunt")}
        </span>
        <svg
          aria-hidden
          className={`${styles.claws} pointer-events-none absolute inset-0 h-full w-full`}
          viewBox="0 0 400 160"
          preserveAspectRatio="none"
          fill="none"
          stroke="var(--color-seal)"
          strokeLinecap="round"
        >
          {CLAWS.map((claw) => (
            <path key={claw.d} d={claw.d} pathLength={1} strokeWidth={claw.width} opacity={claw.opacity} />
          ))}
        </svg>
      </a>
    </h1>
  );
}
