// The pictures on /how-it-works: the real app, driven through one made-up job
// hunt. The API is faked in the page, so no database and no model is touched.
// Run it again when the chat's screens change, and commit what it writes.
//
//   pnpm --filter web build && pnpm --filter web capture:screens
//
// --readme writes the README's pictures to docs/screens as well.

import { spawn } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const PORT = 3124;
const URL_ = `http://localhost:${PORT}`;
const OUT = join("public", "how");
const README = process.argv.includes("--readme") ? join("..", "..", "docs", "screens") : null;

/** One picture for the README, of a whole window. */
async function forReadme(page, name, width) {
  if (!README) return;
  await sharp(await page.screenshot()).resize({ width }).webp({ quality: 82 }).toFile(join(README, `${name}.webp`));
  console.log("readme", name);
}

const job = (i, score, title, company, location, workLabel, more = {}) => ({ jobId: `j${i}`, matchId: `m${i}`, score, title, company, location, workLabel, isRemote: workLabel === "remote", applyUrl: "https://example.com/apply", teamSize: 18, ycBatch: null, source: "test", vectorScore: 0.5, leadProof: "The filters page you rebuilt at Fieldnote.", leadProofType: "experience", standoutProject: null, gaps: [], rationale: "They want React and TypeScript.", hiringSignal: "verified", ...more });
const JOBS = [
  job(0, 86, "Frontend Engineer, New Grad", "Kitefield Labs", "Bengaluru", "hybrid", { rationale: "They want React and TypeScript and say new grads can apply. Your six months at Fieldnote covers both.", leadProof: "The filters page you rebuilt at Fieldnote. It is the same kind of work their team describes, and you can show it.", gaps: ["They mention Playwright tests. You haven't used it, so talk about the Jest tests you wrote."] }),
  job(1, 81, "Product Engineer, Early Career", "Brasswing", "India", "remote"), job(2, 78, "Full Stack Developer", "Loamly", "Pune", "onsite"),
  job(3, 74, "Software Engineer I, Web", "Ottergrid", "Asia", "remote"), job(4, 71, "Design Systems Engineer", "Pebblecast", "Bengaluru", "hybrid"), job(5, 68, "Junior Web Developer", "Tallowby", "Bengaluru", "onsite"),
];
const DRAFTS = { email: { subject: "Frontend role, and a filters page I rebuilt", body: "Hi Kitefield team,\n\nI saw your new grad frontend opening. At Fieldnote I spent six months in React and TypeScript, and rebuilt the filters page that customers use every day.\n\nI'd like to do that kind of work with you. Could we talk for 15 minutes this week?\n\nMeera" }, linkedin: { body: "Hi, I saw the new grad frontend role at Kitefield. I rebuilt the filters page at Fieldnote in React and TypeScript. Could we talk this week?" } };
const SINCE = { newJobs: 12, closest: [], followups: [{ id: "a1", status: "applied", companyName: "Kitefield Labs", company: "Kitefield Labs", roleTitle: "Frontend Engineer, New Grad", title: "Frontend Engineer, New Grad", appliedAt: "2026-12-17T08:00:00Z", nextFollowupAt: "2026-12-24T08:00:00Z" }] };
const fake = ({ drafts, since }) => {
  const real = window.fetch, held = {}; let out;
  window.__go = (k) => held[k]?.();
  window.__say = (...events) => events.forEach((e) => out.enqueue(new TextEncoder().encode(JSON.stringify(e) + "\n")));
  window.__end = () => out.close();
  const hold = (k) => new Promise((r) => (held[k] = r));
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url ?? input, location.href);
    if (!url.pathname.startsWith("/api/")) return real(input, init);
    const json = (b) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/chat") return new Response(new ReadableStream({ start: (c) => { out = c; } }));
    if (url.pathname === "/api/profile") { await hold("profile"); return json({ ok: true, playback: "read", notes: [], canSearch: true }); }
    if (url.pathname === "/api/drafts") { await hold("drafts"); return json({ drafts }); }
    if (url.pathname === "/api/conversations" && !init?.method) return json({ conversations: [] });
    return json({ "/api/account": { authConfigured: true, signedIn: true, email: "meera@example.com", displayName: "Meera Nair", avatarUrl: null, hasSignedInBefore: true }, "/api/usage": { signedIn: true, byokAvailable: true, keys: [], usage: { chat_turn: { used: 3, limit: 50, exempt: false }, search: { used: 1, limit: 10, exempt: false } }, signedInLimits: { chat_turn: 50, search: 10 }, threads: { live: [], archived: [] } }, "/api/since-last-visit": since ?? { newJobs: 0, closest: [], followups: [] }, "/api/digest": { eligible: true, enabled: true } }[url.pathname] ?? { ok: true });
  };
};

async function serve() {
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

async function save(page, name, { clip, width } = {}) {
  const file = join(OUT, `${name}.webp`);
  let picture = sharp(await page.screenshot({ clip }));
  if (width) picture = picture.resize({ width });
  await picture.webp({ quality: 82 }).toFile(file);
  console.log(file, Math.round(statSync(file).size / 1024), "KB");
}

async function hunt(browser, name, viewport, phone) {
  const open = async (since) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, baseURL: URL_ });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (e) => console.error(name, "page error:", e.message.slice(0, 200)));
    await page.route("**/_vercel/**", (r) => r.fulfill({ body: "" }));
    await page.route(/sentry\.io|posthog/, (r) => r.abort());
    await page.addInitScript(fake, { drafts: DRAFTS, since });
    await page.goto("/chat");
    await page.addStyleTag({ content: "*{caret-color:transparent!important}" });
    await page.getByPlaceholder("Type a message").waitFor();
    await page.waitForTimeout(1500);
    return page;
  };
  const shot = async (page, what, wait = 1100, options = { width: phone ? undefined : 1920 }) => {
    await page.waitForTimeout(wait);
    await save(page, `${name}-${what}`, options);
  };

  // A week on: its own visit, so the other one is not disturbed.
  if (phone) {
    const later = await open(SINCE);
    await later.getByRole("button", { name: /follow-up due/ }).click();
    await shot(later, "later");
  }

  const page = await open();
  // The part of the chat's column shown close up.
  const column = async (what) => {
    if (phone) return;
    const box = await page.getByPlaceholder("Type a message").boundingBox();
    const centre = box.x + box.width / 2;
    await save(page, `crop-${what}`, { clip: { x: Math.round(centre - 356), y: 40, width: 712, height: 633 } });
  };
  if (phone) await shot(page, "empty");
  await page.locator('input[type="file"]').first().setInputFiles({ name: "meera-nair-resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 example") });
  if (phone) await shot(page, "reading");
  await page.evaluate(() => __go("profile"));
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    __say({ type: "text", message: "Read it. You're strongest in React, with one internship at Fieldnote. What kind of role do you want, and where?" });
    __end();
  });
  if (phone) await shot(page, "read", 1600);
  await page.getByPlaceholder("Type a message").fill("Frontend, in Bengaluru or remote");
  await page.getByRole("button", { name: "Send" }).click();
  await page.waitForTimeout(400);
  for (const step of ["Looking through the job database", "Read 16 of 24 job posts"]) {
    await page.evaluate((message) => __say({ type: "step", message }), step);
    await page.waitForTimeout(500);
  }
  if (phone) await shot(page, "searching", 700);
  else {
    await page.waitForTimeout(700);
    await column("searching");
  }
  await page.evaluate((jobs) => {
    __say({ type: "jobs", jobs }, { type: "text", message: "6 roles worth a look. I'd start with this one." }, { type: "actions", actions: ["remote-only"] });
    __end();
  }, JOBS);
  await shot(page, "results", 2200);
  await column("results");

  await page.getByRole("button", { name: /See how to pitch it/ }).click();
  await shot(page, "job", 1500);
  await forReadme(page, phone ? "phone" : "job", phone ? 390 : 1280);
  const panel = page.getByRole("complementary", { name: "Job details" });
  const close = async (what, wait) => {
    if (phone) return;
    await page.waitForTimeout(wait);
    const box = await panel.boundingBox();
    await save(page, `crop-${what}`, { clip: { x: Math.round(box.x), y: Math.round(box.y), width: 440, height: Math.min(768, Math.round(box.height)) } });
  };
  await close("job", 0);
  await panel.getByRole("button", { name: "Draft a message" }).click();
  await close("writing", 1300);
  await page.evaluate(() => __go("drafts"));
  await close("draft", 1300);
  if (!phone) await forReadme(page, "draft", 1280);
  if (phone) {
    await panel.getByRole("button", { name: "Back to the job" }).click();
    await panel.getByRole("button", { name: "Mark applied" }).click();
    await shot(page, "applied", 1500);
  }
}

/** The two pages about the site, for the README alone. */
async function pages(browser) {
  if (!README) return;
  for (const [name, path] of [["first-screen", "/"], ["how-it-works", "/how-it-works"]]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, baseURL: URL_ });
    const page = await context.newPage();
    await page.route("**/_vercel/**", (r) => r.fulfill({ body: "" }));
    await page.goto(path);
    // Past the leap, so the tiger has landed.
    await page.waitForTimeout(3500);
    await forReadme(page, name, 1280);
    await context.close();
  }
}

mkdirSync(OUT, { recursive: true });
if (README) mkdirSync(README, { recursive: true });
const stop = await serve();
const browser = await chromium.launch({ channel: "chrome" });
try {
  await pages(browser);
  await hunt(browser, "desktop", { width: 1280, height: 800 }, false);
  await hunt(browser, "phone", { width: 390, height: 844 }, true);
} finally {
  await browser.close();
  stop();
}
