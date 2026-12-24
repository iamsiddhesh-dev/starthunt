// The drawings of How it works: numerals cut out of the tiger, its paw prints
// from one step to the next, water rings, the resume being handed over, claw
// marks, falling petals and the ones its paws throw up. All decoration.

import { SMALL_CLAWS } from "@/components/claws";
import { DIGITS } from "./digits";
import styles from "./how.module.css";

/** The one tiger picture the page loads, for the leap and inside the numerals. */
export const TIGER = "/hero/tiger-800.avif";

const PETAL = "M0 0C-5.2-3.6-7.6-10.4-3.6-14.6L0-12.4L3.6-14.6C7.6-10.4 5.2-3.6 0 0Z";

// The patch of fur behind each numeral, in a 1200 px tiger.
const FUR: Record<number, [number, number]> = { 1: [775, 190], 2: [725, 285], 3: [850, 545], 4: [600, 105] };

export function Numeral({ n }: { n: 1 | 2 | 3 | 4 }) {
  const { w, d } = DIGITS[n];
  const [x, y] = FUR[n];
  const id = `digit-${n}`;
  // 3 and 4 are taller than the others, to look as large.
  const height = n > 2 ? "h-[220px] lg:h-[348px]" : "h-[190px] lg:h-[300px]";
  return (
    <svg data-num aria-hidden viewBox={`0 0 ${w} 300`} className={`block w-auto shrink-0 ${height}`}>
      <defs>
        <clipPath id={id}>
          <path d={d} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <rect width={w} height="300" fill="var(--color-ink)" />
        <g data-fur>
          <image href={TIGER} x={-x} y={-y} width="1200" height="1200" />
        </g>
        <path d={d} fill="none" stroke="var(--color-ink)" strokeWidth="11" />
      </g>
    </svg>
  );
}

const PAW = "M0 -2C9 -2 13 6 19 11C26 17 24 28 14 28C8 28 5 25 0 25C-5 25 -8 28 -14 28C-24 28 -26 17 -19 11C-13 6 -9 -2 0 -2Z";
const TOES = [[-21, -5, -24], [-8.5, -17, -8], [8.5, -17, 8], [21, -5, 24]];

type Point = [number, number];

/** Paw prints walking along a curve, left and right of it in turn. */
function prints([a, b, c, d]: Point[], count: number) {
  const at = (t: number): Point => {
    const u = 1 - t;
    return [0, 1].map((i) => u ** 3 * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t ** 3 * d[i]) as Point;
  };
  // Evenly spaced by distance, not by the curve's own measure.
  const points = Array.from({ length: 201 }, (_, i) => at(i / 200));
  const length = [0];
  for (let i = 1; i < points.length; i++) {
    length.push(length[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return Array.from({ length: count }, (_, i) => {
    const t = Math.max(1, length.findIndex((l) => l >= (length[200] * i) / (count - 1))) / 200;
    const p = at(t);
    const ahead = at(Math.min(1, t + 0.01));
    const behind = at(Math.max(0, t - 0.01));
    const dx = ahead[0] - behind[0];
    const dy = ahead[1] - behind[1];
    const m = Math.hypot(dx, dy);
    return { p, m, dx, dy, side: i % 2 ? 1 : -1, turn: (Math.atan2(dy, dx) * 180) / Math.PI + 90 };
  });
}

export function Trail({ curve, box, count, size, className }: { curve: Point[]; box: Point; count: number; size: number; className: string }) {
  return (
    <svg data-scene aria-hidden viewBox={`0 0 ${box[0]} ${box[1]}`} className={`w-full overflow-visible ${className}`}>
      {prints(curve, count).map(({ p, m, dx, dy, side, turn }, i) => {
        const off = side * size * 0.42;
        const x = (p[0] - (dy / m) * off).toFixed(1);
        const y = (p[1] + (dx / m) * off).toFixed(1);
        return (
          <g key={i} transform={`translate(${x} ${y}) rotate(${turn.toFixed(1)}) scale(${(size / 56).toFixed(3)})`}>
            <g data-paw style={{ animationDelay: `${(0.1 + i * 0.13).toFixed(2)}s` }} fill="var(--color-ink)">
              <path d={PAW} />
              {TOES.map(([tx, ty, lean]) => (
                <ellipse key={tx} cx={tx} cy={ty} rx="6" ry="8.5" transform={`rotate(${lean} ${tx} ${ty})`} />
              ))}
            </g>
          </g>
        );
      })}
    </svg>
  );
}

/** Rings on water under a phone, as on the first screen, in ink. */
export function Water({ className }: { className: string }) {
  return (
    <svg aria-hidden viewBox="-200 -90 400 180" className={`pointer-events-none absolute -translate-x-1/2 overflow-visible ${className}`}>
      {[60, 95, 130, 165, 198].map((r, i) => (
        <ellipse
          key={r}
          data-rip
          rx={r}
          ry={r * 0.42}
          fill="none"
          stroke="var(--color-ink)"
          strokeWidth={2.4 - i * 0.35}
          opacity={0.55 - i * 0.09}
          style={{ animationDelay: `${i * 0.14}s`, transformBox: "fill-box", transformOrigin: "center" }}
        />
      ))}
    </svg>
  );
}

const LINES = [62, 88, 80, 0, 48, 92, 84, 70, 0, 55, 90, 76];

/** The resume, tucked behind the first phone. */
export function Resume({ className }: { className: string }) {
  return (
    <div
      data-sheet
      aria-hidden
      className={`absolute flex aspect-[210/290] -rotate-9 flex-col gap-[9px] overflow-hidden rounded border-2 border-ink bg-[#faf8f3] p-[9%] text-ink ${className}`}
    >
      <b className="font-hunt text-xl leading-tight font-extrabold lg:text-[28px]">Meera Nair</b>
      <span className="mb-2 text-sm leading-tight text-[#4b4945]">Frontend engineer</span>
      {LINES.map((w, i) => (
        <span key={i} className={`block shrink-0 rounded-sm bg-ink/22 ${w ? "h-[7px]" : "h-2 opacity-0"}`} style={{ width: `${w || 1}%` }} />
      ))}
    </div>
  );
}

export function Slash() {
  return (
    <svg data-slash aria-hidden width="44" height="44" viewBox="0 0 100 100" className="block shrink-0 overflow-visible">
      {SMALL_CLAWS.map((d, i) => (
        <path key={d} d={d} fill="var(--color-seal)" style={{ animationDelay: `${0.15 + i * 0.09}s` }} />
      ))}
    </svg>
  );
}

// Places that look scattered and are the same on the server and the browser.
const scatter = (i: number, k: number) => {
  const x = Math.sin(i * 9 + k * 78.2) * 43758.5;
  return x - Math.floor(x);
};

export function Petals({ count }: { count: number }) {
  return Array.from({ length: count }, (_, i) => {
    const size = Math.round(9 + scatter(i, 1) * 11);
    return (
      <svg
        key={i}
        aria-hidden
        width={size}
        height={size}
        viewBox="-9 -16 18 18"
        className={`${styles.petal} pointer-events-none absolute ${i >= 6 ? "max-lg:hidden" : ""}`}
        style={{
          left: `${(((i + scatter(i, 3)) / count) * 96).toFixed(1)}%`,
          top: `${Math.round(40 + scatter(i, 4) * 460)}px`,
          opacity: Number((0.16 + scatter(i, 1) * 0.32).toFixed(2)),
          animationDelay: `-${(scatter(i, 2) * 9).toFixed(1)}s`,
        }}
      >
        <path d={PETAL} fill="var(--color-bone)" transform={`rotate(${Math.round(scatter(i, 5) * 360)} 0 -8)`} />
      </svg>
    );
  });
}

/** Petals thrown up where the paws land. */
export function Puffs() {
  return Array.from({ length: 14 }, (_, i) => {
    const left = i < 8;
    const angle = ((-20 - ((i * 47) % 140)) * Math.PI) / 180;
    const far = 110 + ((i * 53) % 130);
    const size = 16 + (i % 4) * 4;
    return (
      <svg
        key={i}
        aria-hidden
        width={size}
        height={size}
        viewBox="-9 -16 18 18"
        className={`${styles.puff} absolute`}
        style={
          {
            left: left ? "17%" : "84%",
            top: left ? "90%" : "81%",
            "--dx": `${Math.round(Math.cos(angle) * far)}px`,
            "--dy": `${Math.round(Math.sin(angle) * far)}px`,
            "--dr": `${(i * 97) % 360}deg`,
          } as React.CSSProperties
        }
      >
        <path d={PETAL} fill="var(--color-bone)" />
      </svg>
    );
  });
}
