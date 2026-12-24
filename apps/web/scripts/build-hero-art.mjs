// The still pictures of the site: the tiger in two sizes and formats, the rings
// of water around its paw, a strip of grass per layer and screen, and the chat's
// bottom edge and blossoms.
// The output is committed; run this again only to change the art.
//
//   pnpm --filter web build:hero-art

import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const SOURCE = join("art", "tiger.png");
const OUT = join("public", "hero");
const BONE = "#edeae3";
const INK = "#07070a";

mkdirSync(OUT, { recursive: true });

/** The same pseudo-random numbers every run. */
const hash = (i) => {
  const v = Math.sin(i * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};
const f = (n) => n.toFixed(1);
const svg = (width, height, viewBox, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}">${body}</svg>\n`;

// Water seen at an angle: flat ellipses, brightest by the paw, the outer ones
// broken into arcs.
// `drawn` leaves off the outer rings and keeps the others as bright as before.
function rings(count, drawn = count) {
  let body = "";
  let reach = 0;
  for (let i = 0; i < drawn; i++) {
    const rx = 46 * 1.205 ** i;
    const t = i / (count - 1);
    const [h1, h2, h3] = [1, 2, 3].map((k) => hash(i * 5 + k));
    const dash =
      i < 5 ? "" : ` stroke-dasharray="${f(10 + h1 * 46)} ${f(9 + h2 * 30)}" stroke-dashoffset="${f(h3 * 240)}"`;
    body +=
      `<ellipse rx="${f(rx)}" ry="${f(rx * 0.42)}" fill="none" stroke="${BONE}" ` +
      `stroke-width="${(1.7 * (1 - t) + 0.55).toFixed(2)}" opacity="${(0.34 * (1 - t) ** 1.35 + 0.035).toFixed(3)}"${dash}/>`;
    reach = rx;
  }
  const w = Math.ceil(reach + 2) * 2;
  const h = Math.ceil(reach * 0.42 + 2) * 2;
  return svg(w, h, `${-w / 2} ${-h / 2} ${w} ${h}`, body);
}

// One layer of grass as a strip that repeats sideways. `tall` is the height of
// the layer; a few blades stand above it, so the picture is 1.35 times that.
// CSS sets the same ratio (components/hunt/hero.module.css). `half` draws every
// second blade, so the two halves can sway apart.
function grass({ width, tall, count, opacity, stroke, seed, half: part }) {
  const height = Math.round(tall * 1.35);
  const blades = Math.round(count * Math.max(0.65, Math.min(2.2, width / 420)));
  let body = "";
  for (let i = 0; i < blades; i++) {
    if (part !== undefined && i % 2 !== part) continue;
    const s = seed * 7919 + i * 13;
    const [h1, h2, h3, h4, h5] = [1, 2, 3, 4, 5].map((k) => hash(s + k));
    const at = -20 + ((i + h1 * 0.95) / blades) * (width + 40);
    const long = tall * (0.4 + h2 * h2 * 0.95);
    const lean = (h3 - 0.5) * long * 0.5;
    const half = 2.2 + h4 * 4.4;
    // Drawn again a strip away when it crosses an edge, so the repeat has no seam.
    const reach = Math.abs(lean) + half;
    const copies = [at, ...(at - reach < 0 ? [at + width] : []), ...(at + reach > width ? [at - width] : [])];
    for (const x of copies) {
      const tipX = x + lean;
      const tipY = height - long;
      const cX = x + lean * 0.22;
      const cY = height - long * 0.55;
      body +=
        `<path d="M${f(x - half)} ${height}Q${f(cX - half * 0.55)} ${f(cY)} ${f(tipX)} ${f(tipY)}` +
        `Q${f(cX + half * 0.55)} ${f(cY)} ${f(x + half)} ${height}Z" fill="${BONE}" opacity="${((0.45 + h5 * 0.55) * opacity).toFixed(2)}"/>` +
        `<path d="M${f(x)} ${height}Q${f(cX)} ${f(cY)} ${f(tipX)} ${f(tipY)}" fill="none" stroke="${INK}" ` +
        `stroke-width="${(stroke * 0.3).toFixed(2)}" opacity="${(0.4 * opacity).toFixed(2)}"/>`;
    }
  }
  return svg(width, height, `0 0 ${width} ${height}`, body);
}

const drawings = {
  // The outer ten of the 22 ran into the words.
  "rings-desktop": rings(22, 12),
  "rings-tablet": rings(17),
  "rings-phone": rings(11),
};
const layers = {
  "grass-back-desktop": { width: 1440, tall: 135, count: 46, opacity: 0.3, stroke: 1.5, seed: 1 },
  "grass-front-desktop": { width: 1440, tall: 216, count: 34, opacity: 0.62, stroke: 2.4, seed: 40 },
  "grass-back-tablet": { width: 834, tall: 156, count: 38, opacity: 0.3, stroke: 1.4, seed: 1 },
  "grass-front-tablet": { width: 834, tall: 234, count: 26, opacity: 0.6, stroke: 2.2, seed: 40 },
  "grass-back-phone": { width: 390, tall: 101, count: 30, opacity: 0.32, stroke: 1.4, seed: 1 },
  "grass-front-phone": { width: 390, tall: 152, count: 20, opacity: 0.6, stroke: 2.1, seed: 40 },
};
for (const [name, layer] of Object.entries(layers)) {
  drawings[`${name}-a`] = grass({ ...layer, half: 0 });
  drawings[`${name}-b`] = grass({ ...layer, half: 1 });
}
for (const [name, body] of Object.entries(drawings)) writeFileSync(join(OUT, `${name}.svg`), body);

// The chat's bottom edge: two thin layers of grass, cropped to fit any width.
function edge(width, height, layers) {
  const body = layers
    .map((l) => {
      const drawn = grass({ width, tall: l.tall, ...l });
      const inner = drawn.slice(drawn.indexOf(">") + 1, drawn.lastIndexOf("</svg>"));
      return `<g transform="translate(0 ${height - Math.round(l.tall * 1.35)})">${inner}</g>`;
    })
    .join("");
  return svg(width, height, `0 0 ${width} ${height}`, body);
}

// Five petals and their stamens, as on the branch in the tiger's picture.
function blossom(cx, cy, scale, turn) {
  let body = "";
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    const [x, y] = [Math.cos(a) * 6.4, Math.sin(a) * 6.4];
    body +=
      `<ellipse cx="${f(x)}" cy="${f(y)}" rx="5.4" ry="3.6" transform="rotate(${f((a * 180) / Math.PI)} ${f(x)} ${f(y)})" ` +
      `fill="${BONE}" fill-opacity=".14" stroke="${BONE}" stroke-width=".7" stroke-opacity=".75"/>`;
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    body +=
      `<line x1="${f(Math.cos(a) * 1.4)}" y1="${f(Math.sin(a) * 1.4)}" x2="${f(Math.cos(a) * 3.4)}" ` +
      `y2="${f(Math.sin(a) * 3.4)}" stroke="${BONE}" stroke-width=".5" opacity=".6"/>`;
  }
  return `<g transform="translate(${cx} ${cy}) rotate(${turn}) scale(${scale})">${body}<circle r="1.5" fill="${BONE}" opacity=".8"/></g>`;
}

const CHAT = join("public", "chat");
mkdirSync(CHAT, { recursive: true });
writeFileSync(
  join(CHAT, "edge-desktop.svg"),
  edge(1440, 150, [
    { tall: 81, count: 44, opacity: 0.2, stroke: 1.4, seed: 3 },
    { tall: 59, count: 26, opacity: 0.4, stroke: 1.8, seed: 9 },
  ]),
);
writeFileSync(
  join(CHAT, "edge-phone.svg"),
  edge(390, 90, [
    { tall: 52, count: 34, opacity: 0.22, stroke: 1.3, seed: 3 },
    { tall: 39, count: 20, opacity: 0.4, stroke: 1.6, seed: 9 },
  ]),
);
writeFileSync(
  join(CHAT, "blossoms.svg"),
  svg(220, 150, "0 0 220 150", blossom(62, 84, 4.2, 12) + blossom(142, 50, 2.9, 48) + blossom(168, 112, 2.1, -20)),
);

for (const width of [800, 1200]) {
  const resized = sharp(SOURCE).resize(width, width, { fit: "inside", withoutEnlargement: true });
  await resized.clone().avif({ quality: 55, effort: 6 }).toFile(join(OUT, `tiger-${width}.avif`));
  await resized.clone().webp({ quality: 80, effort: 6 }).toFile(join(OUT, `tiger-${width}.webp`));
}

const { width, height } = await sharp(SOURCE).metadata();
console.log(`source ${width}x${height}, ${statSync(SOURCE).size} bytes`);
for (const name of [800, 1200].flatMap((w) => [`tiger-${w}.avif`, `tiger-${w}.webp`])) {
  console.log(`${name} ${statSync(join(OUT, name)).size} bytes`);
}
for (const name of Object.keys(drawings)) console.log(`${name}.svg ${statSync(join(OUT, `${name}.svg`)).size} bytes`);
