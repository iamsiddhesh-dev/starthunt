// JavaScript the home page asks for on first load, from the last `next build`:
// every script tag in the prerendered HTML of `/`, raw and gzipped.
//
//   pnpm --filter web build && pnpm --filter web measure:bundle

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const html = readFileSync(join(process.cwd(), ".next", "server", "app", "index.html"), "utf8");
// `noModule` scripts are for browsers too old to run modules; modern ones skip them.
const tags = [...html.matchAll(/<script[^>]*\ssrc="\/_next\/([^"?]+\.js)[^"]*"[^>]*>/g)].filter(
  (m) => !/\snomodule/i.test(m[0]),
);
const files = [...new Set(tags.map((m) => decodeURIComponent(m[1])))];

let raw = 0;
let gzip = 0;
for (const f of files) {
  const body = readFileSync(join(process.cwd(), ".next", f));
  raw += body.length;
  gzip += gzipSync(body).length;
}

const kb = (n) => (n / 1024).toFixed(1);
console.log(`${files.length} scripts, ${kb(raw)} KB raw, ${kb(gzip)} KB gzipped`);
