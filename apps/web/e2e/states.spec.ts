// The pages and lines for when something is missing, slow, broken or offline.

import { expect, test, type Page } from "@playwright/test";
import { FOUND, openChat, say, serve } from "./fake";

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
});

const emptyChat = (page: Page) => page.getByRole("heading", { name: /Show me your resume/ });
const results = (page: Page) => page.getByRole("button", { name: /See how to pitch it/ });

test("an unknown address answers 404 with our page", async ({ page }) => {
  await serve(page);
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Nothing to hunt here" })).toBeVisible();
  await expect(page).toHaveTitle("Not found · startHunt");
  await expect(page.getByRole("link", { name: "Go to the start" })).toHaveAttribute("href", "/");
  await page.getByRole("link", { name: "Open the chat" }).click();
  await expect(emptyChat(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a screen that breaks shows the error page, and reports it", async ({ page }) => {
  // A stored message of the wrong shape, which the thread cannot draw.
  await serve(page, { messages: [{ id: "1", role: "user", kind: "text", text: 5 }] });
  await page.goto("/chat");
  await expect(page.getByRole("heading", { name: "Something broke on my side" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Write to me" })).toHaveAttribute("href", /^mailto:/);
  await expect(page).toHaveTitle("Not found · startHunt");
  expect(errors.join()).toContain("startsWith");
});

test("a chat that is slow to open says so", async ({ page }) => {
  await serve(page, { hangs: true });
  await page.goto("/chat");
  await expect(page.getByText("Opening your chat")).toBeVisible();
  await expect(page.getByText("This is taking longer than usual.")).toBeHidden();
  await expect(page.getByText("This is taking longer than usual. Still trying.")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('img[src="/chat/blossoms.svg"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a chat that cannot be fetched says the messages are saved", async ({ page }) => {
  await openChat(page, { messages: FOUND, threadFails: true });
  await expect(page.getByRole("heading", { name: "I couldn't load your chat" })).toBeVisible();
  await page.evaluate(() => ((window as { __online?: boolean }).__online = true));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(results(page)).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Start a new chat" }).click();
  await expect(emptyChat(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test("offline is said, and what they typed stays", async ({ page, context }) => {
  await openChat(page, { messages: FOUND });
  const box = page.getByPlaceholder("Type a message");
  await context.setOffline(true);
  await expect(page.getByText("You're offline")).toBeVisible();
  await box.fill("still here");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await box.press("Enter");
  await expect(box).toHaveValue("still here");
  await context.setOffline(false);
  await expect(page.getByText("You're offline")).toBeHidden();
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  expect(errors).toEqual([]);
});

test("a reply can be stopped, and what it said stays", async ({ page }) => {
  await openChat(page, {
    holds: true,
    stream: [{ type: "conversation", conversationId: "c1" }, { type: "text-delta", delta: "Here is the first half" }],
  });
  await say(page, "tell me everything");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("You stopped this reply.")).toBeVisible();
  await expect(page.getByText("Here is the first half")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeHidden();
  await expect(page.getByPlaceholder("Type a message")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("a message that is too long says so and is not sent", async ({ page }) => {
  await openChat(page, { messages: FOUND });
  const box = page.getByPlaceholder("Type a message");
  await box.fill("a".repeat(12_005));
  await expect(page.getByText("Too long by 5 characters.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(errors).toEqual([]);
});

// A broken link needs no database, so it can be looked at here. The other two
// pages are the same frame (tests/digest.test.ts has their answers).
test("a broken unsubscribe link says so, and moves only for those who want it to", async ({ page }) => {
  const response = await page.goto("/api/digest/unsubscribe?u=nobody&t=nothing");
  expect(response?.status()).toBe(400);
  await expect(page.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the chat" })).toHaveAttribute("href", "/chat");
  expect(await page.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  expect(errors).toEqual([]);
});

test("a follow-up that could not be marked as sent stays, and says so", async ({ page }) => {
  await openChat(page, { followupFails: true });
  await page.getByRole("button", { name: "1 follow-up due" }).click();
  await page.getByRole("button", { name: "Mark sent" }).click();
  await expect(page.getByText("Couldn't save that. Try again.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark sent" })).toBeEnabled();
});
