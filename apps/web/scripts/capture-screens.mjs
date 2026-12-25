// The pictures on /how-it-works: the real app, driven through one made-up job
// hunt. The API is faked in the page, so no database and no model is touched.
// Run it again when the chat's screens change, and commit what it writes.
//
//   pnpm --filter web build && pnpm --filter web capture:screens
//
// --readme writes the README's two still pictures to docs/screens as well. Its
// moving ones come from capture-clips.mjs.

import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { ASK, FOUND, JOBS, READ_IT, RESUME, SINCE, STEPS, openChat, serve } from "./lib/made-up-hunt.mjs";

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

async function save(page, name, { clip, width } = {}) {
  const file = join(OUT, `${name}.webp`);
  let picture = sharp(await page.screenshot({ clip }));
  if (width) picture = picture.resize({ width });
  await picture.webp({ quality: 82 }).toFile(file);
  console.log(file, Math.round(statSync(file).size / 1024), "KB");
}

async function hunt(browser, name, viewport, phone) {
  const open = (since) => openChat(browser, { port: PORT, viewport, phone, since });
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
  await page.locator('input[type="file"]').first().setInputFiles(RESUME);
  if (phone) await shot(page, "reading");
  await page.evaluate(() => __go("profile"));
  await page.waitForTimeout(400);
  await page.evaluate((message) => {
    __say({ type: "text", message });
    __end();
  }, READ_IT);
  if (phone) await shot(page, "read", 1600);
  await page.getByPlaceholder("Type a message").fill(ASK);
  await page.getByRole("button", { name: "Send" }).click();
  await page.waitForTimeout(400);
  for (const step of STEPS) {
    await page.evaluate((message) => __say({ type: "step", message }), step);
    await page.waitForTimeout(500);
  }
  if (phone) await shot(page, "searching", 700);
  else {
    await page.waitForTimeout(700);
    await column("searching");
  }
  await page.evaluate(([jobs, message]) => {
    __say({ type: "jobs", jobs }, { type: "text", message }, { type: "actions", actions: ["remote-only"] });
    __end();
  }, [JOBS, FOUND]);
  await shot(page, "results", 2200);
  await column("results");

  await page.getByRole("button", { name: /See how to pitch it/ }).click();
  await shot(page, "job", 1500);
  if (!phone) await forReadme(page, "job", 1280);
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
  if (phone) {
    await panel.getByRole("button", { name: "Back to the job" }).click();
    await panel.getByRole("button", { name: "Mark applied" }).click();
    await shot(page, "applied", 1500);
  }
}

/** The first screen, for the README alone. */
async function firstScreen(browser) {
  if (!README) return;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, baseURL: URL_ });
  const page = await context.newPage();
  await page.route("**/_vercel/**", (r) => r.fulfill({ body: "" }));
  await page.goto("/");
  // Past the opening, so the tiger has landed.
  await page.waitForTimeout(3500);
  await forReadme(page, "first-screen", 1280);
  await context.close();
}

mkdirSync(OUT, { recursive: true });
if (README) mkdirSync(README, { recursive: true });
const stop = await serve(PORT);
const browser = await chromium.launch({ channel: "chrome" });
try {
  await firstScreen(browser);
  await hunt(browser, "desktop", { width: 1280, height: 800 }, false);
  await hunt(browser, "phone", { width: 390, height: 844 }, true);
} finally {
  await browser.close();
  stop();
}
