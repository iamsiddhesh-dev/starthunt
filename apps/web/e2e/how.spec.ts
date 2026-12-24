// How it works: reached from the tiger, whole without its script, and still for
// someone who asked for less motion.

import { expect, test, type Page } from "@playwright/test";
import { serve } from "./fake";

const heading = (page: Page) => page.getByRole("heading", { level: 1, name: /I read the job posts/ });

/** Parts of the page that are on it and cannot be seen. */
const unseen = (page: Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll<Element>("[data-in], [data-num], [data-paw]")].filter(
        (e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).opacity !== "1",
      ).length,
  );

test("it opens from the tiger and leads to the chat", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await serve(page);
  await page.goto("/");
  await page.getByRole("navigation", { name: "More" }).getByRole("link", { name: "How it works" }).click();
  await expect(heading(page)).toBeVisible();
  for (const step of [1, 2, 3, 4]) await expect(page.getByRole("heading", { name: new RegExp(`^Step ${step}:`) })).toHaveCount(1);

  // A part lower down plays when it comes on screen, and ends up whole.
  const count = page.locator("[data-count]");
  await count.scrollIntoViewIfNeeded();
  await expect(count).toHaveText("19,361");

  await page.getByRole("link", { name: "Show me your resume" }).first().click();
  await expect(page.getByRole("heading", { name: /Show me your resume\. I'll find/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("it is whole without its script", async ({ browser, viewport, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport, baseURL });
  const page = await context.newPage();
  await page.goto("/how-it-works");
  await expect(heading(page)).toBeVisible();
  await expect(page.locator("[data-count]")).toHaveText("19,361");
  // The top plays by itself and ends; nothing lower down is ever hidden.
  await expect.poll(() => unseen(page), { timeout: 10_000 }).toBe(0);
  await context.close();
});

test("nothing moves there for someone who asked for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await serve(page);
  await page.goto("/how-it-works");
  await expect(heading(page)).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  expect(await unseen(page)).toBe(0);
});
