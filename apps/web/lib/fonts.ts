// Two type families, self-hosted so no page load waits on someone else's CDN.
// Both are from Fontshare (Indian Type Foundry, free for commercial use):
// Bespoke Slab for headings and the wordmark, Ranade for everything else.
import localFont from "next/font/local";

export const ranade = localFont({
  src: [
    { path: "../fonts/Ranade-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/Ranade-Medium.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-ranade",
  display: "swap",
});

export const bespokeSlab = localFont({
  src: [
    { path: "../fonts/BespokeSlab-Medium.woff2", weight: "500", style: "normal" },
    { path: "../fonts/BespokeSlab-Bold.woff2", weight: "700", style: "normal" },
    { path: "../fonts/BespokeSlab-Extrabold.woff2", weight: "800", style: "normal" },
  ],
  variable: "--font-bespoke-slab",
  display: "swap",
});

// Bespoke Slab draws old-style digits that sit at different heights, so headings
// take their digits from Ranade: a face for 0-9 only, listed before the slab.
// No fallback face, which would catch every other letter.
export const slabDigits = localFont({
  src: [{ path: "../fonts/Ranade-Medium.woff2", weight: "500 800", style: "normal" }],
  variable: "--font-slab-digits",
  display: "swap",
  declarations: [{ prop: "unicode-range", value: "U+30-39" }],
  adjustFontFallback: false,
  preload: false,
});
