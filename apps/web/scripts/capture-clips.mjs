// The moving pictures in the README: the real app, driven through the made-up
// job hunt of capture-screens.mjs and recorded as it draws.
//
//   pnpm --filter web build && pnpm --filter web capture:clips
//
// Chrome sends a picture each time the page changes, with the time it was drawn,
// so a clip plays at the speed the app ran at. The waits stand in for the
// server: a real search takes longer than the one shown.

import { statSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { ASK, FOUND, JOBS, READ_IT, RESUME, STEPS, openChat, serve } from "./lib/made-up-hunt.mjs";

const PORT = 3125;
const OUT = join("..", "..", "docs", "screens");
const VIEWPORT = { width: 1100, height: 688 };
/** Pictures closer together than this are dropped. GIF counts time in 10 ms. */
const GAP_MS = 120;
const LAST_MS = 2500;

/** Record the page while `act` runs, and write it as a GIF. */
async function clip(page, name, act) {
  const frames = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ at: metadata.timestamp * 1000, data });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "png" });
  await act();
  await cdp.send("Page.stopScreencast");
  await cdp.detach();
  const ended = performance.now();

  // The last picture of each gap is kept, so nothing ends half drawn.
  const kept = frames.filter((f, i) => {
    const next = frames[i + 1];
    return !next || Math.floor(next.at / GAP_MS) > Math.floor(f.at / GAP_MS);
  });
  const delay = kept.map((f, i) => (kept[i + 1] ? Math.max(20, Math.round((kept[i + 1].at - f.at) / 10) * 10) : LAST_MS));
  const file = join(OUT, `${name}.gif`);
  await sharp(kept.map((f) => Buffer.from(f.data, "base64")), { join: { animated: true } })
    .gif({ delay, loop: 0, colours: 64, dither: 0, effort: 3 })
    .toFile(file);
  const encoded = ((performance.now() - ended) / 1000).toFixed(0);
  const seconds = delay.reduce((a, b) => a + b, 0) / 1000;
  console.log(file, `${kept.length} pictures, ${seconds.toFixed(1)} s, ${Math.round(statSync(file).size / 1024)} KB, encoded in ${encoded} s`);
}

/** A pointer, so it can be seen what was clicked. */
async function pointer(page) {
  await page.evaluate(() => {
    const dot = document.createElement("div");
    dot.id = "pointer";
    dot.style.cssText =
      "position:fixed;left:0;top:0;z-index:9999;width:22px;height:22px;margin:-11px;border-radius:50%;pointer-events:none;background:rgb(255 255 255/.35);border:2px solid #fff;transition:transform .45s ease-out,scale .12s;transform:translate(760px,330px)";
    document.body.append(dot);
  });
  return async (target) => {
    const box = await target.boundingBox();
    const at = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
    await page.evaluate(([x, y]) => (document.getElementById("pointer").style.transform = `translate(${x}px,${y}px)`), at);
    await page.waitForTimeout(550);
    await page.evaluate(() => {
      const dot = document.getElementById("pointer");
      dot.style.scale = ".7";
      setTimeout(() => (dot.style.scale = "1"), 140);
    });
    await target.click();
  };
}

const say = (page, ...events) => page.evaluate((e) => __say(...e), events);

/** The reply, a few words at a time, as the server sends it. */
async function stream(page, message, pause = 70) {
  for (const words of message.match(/\S+\s*\S*\s*/g)) {
    await say(page, { type: "text-delta", delta: words });
    await page.waitForTimeout(pause);
  }
  await say(page, { type: "text", message });
}

const stop = await serve(PORT);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await openChat(browser, { port: PORT, viewport: VIEWPORT, scale: 1 });
  const click = await pointer(page);
  const box = page.getByPlaceholder("Type a message");

  await clip(page, "search", async () => {
    await page.waitForTimeout(600);
    page.once("filechooser", (chooser) => chooser.setFiles(RESUME));
    await click(page.getByRole("button", { name: "Attach resume", exact: true }));
    await page.waitForTimeout(900);
    await page.evaluate(() => __go("profile"));
    await page.waitForTimeout(250);
    await stream(page, READ_IT);
    await page.evaluate(() => __end());
    await page.waitForTimeout(500);
    await click(box);
    await box.pressSequentially(ASK, { delay: 20 });
    await click(page.getByRole("button", { name: "Send" }));
    await page.waitForTimeout(500);
    for (const message of STEPS) {
      await say(page, { type: "step", message });
      await page.waitForTimeout(1000);
    }
    await say(page, { type: "jobs", jobs: JOBS });
    await page.waitForTimeout(700);
    await stream(page, FOUND);
    await say(page, { type: "actions", actions: ["remote-only"] });
    await page.evaluate(() => __end());
    await page.waitForTimeout(1200);
  });

  await clip(page, "draft", async () => {
    await page.waitForTimeout(700);
    await click(page.getByRole("button", { name: /See how to pitch it/ }));
    await page.waitForTimeout(2400);
    const panel = page.getByRole("complementary", { name: "Job details" });
    await click(panel.getByRole("button", { name: "Draft a message" }));
    await page.waitForTimeout(1500);
    await page.evaluate(() => __go("drafts"));
    await page.waitForTimeout(1500);
  });
} finally {
  await browser.close();
  stop();
}
