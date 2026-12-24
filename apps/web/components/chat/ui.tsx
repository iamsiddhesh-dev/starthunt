// What the chat's screens share: the button styles, the small drawings, and how
// a panel or dialog takes and gives back the keyboard.

import { useEffect, useRef } from "react";

export { button, ICON, SMALL_ICON } from "@/components/buttons";
export { Rings } from "@/components/Rings";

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
