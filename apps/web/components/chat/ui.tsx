// What the chat's screens share: the button styles, the small drawings, and how
// a panel or dialog takes and gives back the keyboard.

import { useEffect, useRef } from "react";

const BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-[18px] text-base leading-tight font-medium whitespace-nowrap transition active:scale-[.97] disabled:opacity-60";

// No text colour here: a button takes it from around it, so a screen can make one
// dim or red without the two classes fighting.
export const button = {
  /** One per screen. */
  main: `${BUTTON} border-seal bg-seal text-white`,
  outline: `${BUTTON} border-bone/28 hover:bg-raise`,
  quiet: `${BUTTON} border-transparent hover:bg-raise`,
  icon: "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition hover:bg-raise active:scale-[.97] disabled:opacity-40",
};

export const ICON = { size: 20, strokeWidth: 1.7 } as const;
export const SMALL_ICON = { size: 18, strokeWidth: 1.7 } as const;

export function Wordmark({ className = "text-xl" }: { className?: string }) {
  return (
    <span className="flex items-center gap-[9px]">
      <span className="h-2 w-2 rounded-full bg-seal" />
      <span className={`font-hunt font-bold ${className}`}>startHunt</span>
    </span>
  );
}

/** Three strokes, drawn when a job is marked applied. */
export function Claw({ size = 16 }: { size?: number }) {
  return (
    <svg
      aria-hidden
      className="claw shrink-0 text-claw"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      <path pathLength={1} strokeWidth={2} d="M6 4C9 9 11 14 12 20" />
      <path pathLength={1} strokeWidth={2.6} d="M11 3C14 8 16 14 17 20" />
      <path pathLength={1} strokeWidth={1.8} d="M16 4C18.5 8 20 12 21 17" />
    </svg>
  );
}

/** Rings on water, while something is being done. */
export function Rings({ small }: { small?: boolean }) {
  return (
    <svg
      aria-hidden
      className="shrink-0 overflow-visible text-bone"
      width={small ? 44 : 64}
      height={small ? 28 : 40}
      viewBox="-32 -20 64 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
    >
      {[1, 0.66, 0.33].map((still, i) => (
        // The sizes show only when nothing moves.
        <ellipse
          key={still}
          className="ring"
          rx="30"
          ry="13"
          opacity=".35"
          style={{ "--still": still, animationDelay: `${i * 0.6}s` } as React.CSSProperties}
        />
      ))}
      <circle r="2.5" fill="var(--color-seal)" stroke="none" />
    </svg>
  );
}

/**
 * For something that opens over the chat: it takes the keyboard, Escape closes
 * it, and focus goes back where it was. Put the ref on what should have focus
 * first.
 */
export function useOverlay<T extends HTMLElement = HTMLButtonElement>(onClose: () => void, locked = false) {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  const busy = useRef(locked);
  useEffect(() => {
    close.current = onClose;
    busy.current = locked;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy.current) close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus();
    };
  }, []);
  return ref;
}
