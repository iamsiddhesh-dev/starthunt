// The one big movement of the first screen: the tiger crouches, jumps at the
// headline, eats the letters, and ink floods out from the bite. Measured once, at
// the tap, then handed to the browser as keyframes, so nothing runs per frame.

/** The timeline in seconds. */
export const LEAP = {
  crouch: 0.18,
  launch: 0.3,
  apex: 0.41,
  impact: 0.52,
  settle: 0.62,
  end: 0.8,
} as const;

/** The ink starts after the landing and covers the screen before the chat is swapped in. */
export const INK = { delay: 0.88, cover: 0.55, fadeDelay: 0.1, fade: 0.32 } as const;

// Where the mouth is on the artwork, as a share of its box.
const MOUTH = { x: 0.4, y: 0.74 };

const OFFSETS = [0, LEAP.crouch, LEAP.launch, LEAP.apex, LEAP.impact, LEAP.settle, LEAP.end].map(
  (t) => t / LEAP.end,
);
const EASINGS = ["ease-in", "ease-out", "ease-out", "ease-in", "ease-out", "ease-out", "linear"];

// Growth (coming towards the viewer) times squash and stretch (the spring in
// the body). Blended into one list it inflates like a balloon.
const GROWTH = [1, 1.0, 1.05, 1.2, 1.35, 1.28, 1.18];
const SQUASH_X = [1, 1.08, 0.92, 0.97, 1.12, 1.02, 1.0];
const SQUASH_Y = [1, 0.9, 1.14, 1.05, 0.88, 1.0, 1.0];
const TILT = [0, 3, -6, -9, -4, -6, -5];
const IMPACT = 4;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LeapFrame {
  offset: number;
  easing: string;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotate: number;
}

/**
 * The tiger's way from its box to the headline. `x` and `y` move on different
 * curves, which is what makes it an arc and not a slide.
 */
export function leapFrames(tiger: Box, target: { x: number; y: number }): LeapFrame[] {
  const scaleX = GROWTH.map((g, i) => g * SQUASH_X[i]);
  const scaleY = GROWTH.map((g, i) => g * SQUASH_Y[i]);
  // Scaling is from the bottom middle, which moves the mouth; that is taken off
  // again so the landing is on the words.
  const dx = target.x - (tiger.left + tiger.width * MOUTH.x) - (MOUTH.x - 0.5) * tiger.width * (scaleX[IMPACT] - 1);
  const dy = target.y - (tiger.top + tiger.height * MOUTH.y) - (MOUTH.y - 1) * tiger.height * (scaleY[IMPACT] - 1);
  // Always above where it starts, also when the headline is below the tiger (phones).
  const rise = Math.min(120, Math.max(55, Math.abs(dy) * 0.32));
  const apex = Math.min(dy * 0.5, 0) - rise;

  const x = [0, 8, 0, dx * 0.5, dx, dx * 1.03, dx];
  const y = [0, 14, 4, apex, dy, dy + 10, dy];
  return OFFSETS.map((offset, i) => ({
    offset,
    easing: EASINGS[i],
    x: x[i],
    y: y[i],
    scaleX: scaleX[i],
    scaleY: scaleY[i],
    rotate: TILT[i],
  }));
}

const transform = (f: LeapFrame) =>
  `translate(${f.x}px, ${f.y}px) scale(${f.scaleX.toFixed(3)}, ${f.scaleY.toFixed(3)}) rotate(${f.rotate}deg)`;

const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

const ms = (seconds: number) => seconds * 1000;

/**
 * Play the leap inside `scene`, which marks its parts with data-leap. Returns
 * where it landed, which is where the ink starts.
 */
export function playLeap(scene: HTMLElement): { x: number; y: number } {
  const tiger = scene.querySelector<HTMLElement>('[data-leap="tiger"]')!;
  const headline = scene.querySelector<HTMLElement>('[data-leap="headline"]')!;
  const target = centre(headline);

  // Measured without the hover scale or the breathing on it.
  scene.dataset.leaping = "true";
  const box = tiger.parentElement!.getBoundingClientRect();
  tiger.animate(
    leapFrames(box, target).map((f) => ({ offset: f.offset, easing: f.easing, transform: transform(f) })),
    { duration: ms(LEAP.end), fill: "forwards" },
  );

  // The letters nearest the tiger go first, and only once it has arrived.
  const letters = [...headline.querySelectorAll<HTMLElement>('[data-leap="letter"]')];
  letters
    .map((el) => ({ el, at: centre(el) }))
    .sort((a, b) => b.at.x - a.at.x)
    .forEach(({ el, at }, rank) => {
      const dx = target.x - at.x;
      el.animate(
        { transform: `translate(${dx}px, ${target.y - at.y}px) scale(0) rotate(${dx > 0 ? 35 : -35}deg)`, opacity: 0 },
        { delay: ms(LEAP.impact - 0.04) + rank * 18, duration: 260, easing: "ease-in", fill: "forwards" },
      );
    });

  scene.querySelector<HTMLElement>('[data-leap="wave"]')!.animate(
    [
      { transform: "translate(-50%, -50%) scale(0)", opacity: 0 },
      { opacity: 0.75, offset: 0.4 },
      { transform: "translate(-50%, -50%) scale(9)", opacity: 0 },
    ],
    { delay: ms(LEAP.impact + 0.02), duration: 850, easing: "ease-out", fill: "both" },
  );
  const wave = scene.querySelector<HTMLElement>('[data-leap="wave"]')!;
  wave.style.left = `${target.x}px`;
  wave.style.top = `${target.y}px`;

  return target;
}
