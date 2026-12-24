// How heavy and how busy the first screen, the chat and How it works are, in the installed Chrome:
// Lighthouse (score, LCP, CLS), what is downloaded, and how hard the main thread
// works while nobody touches the page.
//
//   pnpm --filter web build && pnpm --filter web measure:web -- --label before
//
// --url measures a server that is already running. --runs changes the number of
// runs of each timed measure (the median is printed). --check fails if a figure
// is over its budget (scripts/web-budgets.json), which CI does.
//
// The API is blocked: on a developer's computer it reaches the real database,
// and every visit to /chat would make a visitor there.

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const label = flag("label", null);
const runs = Number(flag("runs", "5"));
const PORT = 3123;
const DEBUG_PORT = 9223;
const URL_ = flag("url", `http://localhost:${PORT}/`);

const IDLE_MS = 10_000;
const SLOWER_CPU = 4;
// Error reports and usage counts from these runs stay out of the real projects.
const BLOCKED = ["*.sentry.io*", "*.posthog.com*", "*/api/*"];

const SCREENS = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
};

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const kb = (bytes) => Math.round(bytes / 102.4) / 10;

async function serve() {
  if (flag("url", null)) return () => {};
  const child = spawn(process.execPath, [join("node_modules", "next", "dist", "bin", "next"), "start", "-p", String(PORT)], {
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await fetch(URL_).then((r) => r.ok, () => false)) return () => child.kill();
  }
  child.kill();
  throw new Error("next start did not answer. Run `next build` first.");
}

async function lighthouseRuns(url, screen) {
  const results = [];
  for (let i = 0; i < runs; i++) {
    const browser = await chromium.launch({ channel: "chrome", args: [`--remote-debugging-port=${DEBUG_PORT}`] });
    const { lhr } = await lighthouse(
      url,
      { port: DEBUG_PORT, logLevel: "error", onlyCategories: ["performance"], blockedUrlPatterns: BLOCKED },
      screen === "desktop" ? desktopConfig : undefined,
    );
    await browser.close();
    if (lhr.runtimeError) throw new Error(lhr.runtimeError.message);
    results.push({
      score: Math.round(lhr.categories.performance.score * 100),
      lcpMs: Math.round(lhr.audits["largest-contentful-paint"].numericValue),
      tbtMs: Math.round(lhr.audits["total-blocking-time"].numericValue),
      cls: Math.round(lhr.audits["cumulative-layout-shift"].numericValue * 1000) / 1000,
    });
  }
  return Object.fromEntries(Object.keys(results[0]).map((k) => [k, median(results.map((r) => r[k]))]));
}

async function open(browser, screen) {
  const page = await browser.newPage(SCREENS[screen]);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setBlockedURLs", { urls: BLOCKED });
  return { page, cdp };
}

/** What one first visit downloads, as sent over the wire. */
async function downloads(url, browser, screen) {
  const { page, cdp } = await open(browser, screen);
  const seen = new Map();
  cdp.on("Network.responseReceived", (e) => seen.set(e.requestId, { type: e.type, url: e.response.url }));
  cdp.on("Network.loadingFinished", (e) => {
    const r = seen.get(e.requestId);
    if (r) r.bytes = e.encodedDataLength;
  });
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(4_000);
  const families = await page.evaluate(() => [
    ...new Set([...document.fonts].map((f) => f.family.replace(/"/g, "")).filter((f) => !/fallback/i.test(f))),
  ]);
  await page.close();

  const done = [...seen.values()].filter((r) => r.bytes !== undefined);
  const of = (type) => done.filter((r) => r.type === type);
  const total = (list) => kb(list.reduce((sum, r) => sum + r.bytes, 0));
  return {
    scriptKb: total(of("Script")),
    imageKb: total(of("Image")),
    fontKb: total(of("Font")),
    totalKb: total(done),
    fontFiles: of("Font").length,
    fontFamilies: families.length,
    images: of("Image").map((r) => ({ path: new URL(r.url).pathname + new URL(r.url).search, kb: kb(r.bytes) })),
  };
}

/** Main thread work over ten quiet seconds on a slower CPU. */
async function idle(url, browser, screen) {
  const { page, cdp } = await open(browser, screen);
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(5_000);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: SLOWER_CPU });
  await cdp.send("Performance.enable");
  const read = async () =>
    Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const before = await read();
  await page.waitForTimeout(IDLE_MS);
  const after = await read();
  await page.close();
  const diff = (name) => after[name] - before[name];
  return {
    mainThreadMs: Math.round(diff("TaskDuration") * 1000),
    scriptMs: Math.round(diff("ScriptDuration") * 1000),
    styleRecalcs: diff("RecalcStyleCount"),
    layouts: diff("LayoutCount"),
  };
}

async function measure(url) {
  const screens = {};
  for (const screen of Object.keys(SCREENS)) {
    const timed = await lighthouseRuns(url, screen);
    const browser = await chromium.launch({ channel: "chrome" });
    const loaded = await downloads(url, browser, screen);
    const quiet = [];
    for (let i = 0; i < Math.min(runs, 3); i++) quiet.push(await idle(url, browser, screen));
    report.chrome = browser.version();
    await browser.close();
    screens[screen] = {
      lighthouse: timed,
      downloads: loaded,
      idle: Object.fromEntries(Object.keys(quiet[0]).map((k) => [k, median(quiet.map((q) => q[k]))])),
    };
  }
  return screens;
}

const stop = await serve();
const report = { url: URL_, runs };
try {
  report.screens = await measure(URL_);
  // With --url, only that page.
  if (!flag("url", null)) {
    report.chat = await measure(new URL("/chat", URL_).href);
    report.how = await measure(new URL("/how-it-works", URL_).href);
  }
} finally {
  stop();
}

console.log(JSON.stringify(report, null, 2));
if (process.argv.includes("--check")) {
  const budgets = JSON.parse(readFileSync(join("scripts", "web-budgets.json"), "utf8"));
  const over = [];
  // "screens" is the first screen, "chat" is /chat, "how" is /how-it-works.
  const PATHS = { screens: "", chat: "/chat ", how: "/how-it-works " };
  for (const page of Object.keys(PATHS)) {
    for (const [screen, limits] of Object.entries(report[page] ? budgets[page] : {})) {
      const got = { ...report[page][screen].lighthouse, ...report[page][screen].downloads, ...report[page][screen].idle };
      const where = PATHS[page] + screen;
      for (const [name, limit] of Object.entries(limits)) {
        // A score must be at least its figure; everything else at most.
        const ok = name === "score" ? got[name] >= limit : got[name] <= limit;
        console.log(`${ok ? "ok  " : "OVER"} ${where} ${name}: ${got[name]} (budget ${limit})`);
        if (!ok) over.push(`${where} ${name}`);
      }
    }
  }
  if (over.length) process.exitCode = 1;
}
if (label) {
  mkdirSync(join("scripts", "results"), { recursive: true });
  writeFileSync(join("scripts", "results", `web-${label}.json`), JSON.stringify(report, null, 2) + "\n");
}
