// A disc of ink that grows from the bite until it covers the screen, hiding the
// change from the first screen to the chat, then fades to show it.

import styles from "./hero.module.css";
import { INK } from "./leap";

export interface Ink {
  x: number;
  y: number;
  revealing: boolean;
}

export default function InkWipe({ ink }: { ink: Ink }) {
  // Times its radius of 5px: the size on the board, or more on a screen too big
  // for that.
  const reach = Math.hypot(Math.max(ink.x, window.innerWidth - ink.x), Math.max(ink.y, window.innerHeight - ink.y));
  const [duration, delay] = ink.revealing ? [INK.fade, INK.fadeDelay] : [INK.cover, INK.delay];
  return (
    <div
      aria-hidden
      className={ink.revealing ? `${styles.ink} ${styles.inkOut}` : styles.ink}
      style={
        {
          left: ink.x,
          top: ink.y,
          animationDuration: `${duration}s`,
          animationDelay: `${delay}s`,
          "--ink-scale": Math.max(420, Math.ceil(reach / 5) + 2),
        } as React.CSSProperties
      }
    />
  );
}
