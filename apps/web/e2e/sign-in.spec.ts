// The chat's own address, coming back from Google, and signing out.

import { expect, test, type Page } from "@playwright/test";
import { FOUND, openChat, say, serve } from "./fake";

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const emptyChat = (page: Page) => page.getByRole("heading", { name: /Show me your resume/ });
const tiger = (page: Page) => page.getByAltText(/woodcut-style tiger/);
const home = (page: Page) => page.getByRole("link", { name: "startHunt, back to the first screen" });

async function openAccount(page: Page, isMobile: boolean | undefined) {
  if (isMobile) {
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: /Meera Nair|Not signed in/ }).click();
  } else {
    await page.getByRole("button", { name: "Account", exact: true }).click();
  }
}

// The redirect to Google, answered with "stay where you are".
async function holdGoogle(page: Page) {
  const asked: string[] = [];
  await page.route("**/auth/v1/**", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 204 });
  });
  return asked;
}

test("the chat keeps its address through reload, back and forward", async ({ page }) => {
  await serve(page);
  await page.goto("/");
  const first = "startHunt: startup jobs that fit your resume";
  await expect(page).toHaveTitle(first);
  await page.getByRole("button", { name: /start hunt/ }).click();
  await expect(emptyChat(page)).toBeVisible();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page).toHaveTitle("Chat · startHunt");

  await page.reload();
  await expect(emptyChat(page)).toBeVisible();
  await expect(tiger(page)).toBeHidden();

  await page.goBack();
  await expect(tiger(page)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(page).toHaveTitle(first);
  await page.goForward();
  await expect(emptyChat(page)).toBeVisible();
  await expect(page).toHaveTitle("Chat · startHunt");

  await home(page).click();
  await expect(tiger(page)).toBeVisible();
  await expect(page).toHaveTitle(first);
  await expect(page.locator("title")).toHaveCount(1);
  // And it can be left again.
  await page.getByRole("button", { name: /start hunt/ }).click();
  await expect(emptyChat(page)).toBeVisible();
});

test("/hunt opens the chat", async ({ page }) => {
  await serve(page);
  await page.goto("/hunt");
  await expect(page).toHaveURL(/\/chat$/);
  await expect(emptyChat(page)).toBeVisible();
});

for (const [query, title] of [
  ["auth_error=access_denied", "You're not signed in"],
  ["auth_error=exchange_failed", "Google sign-in didn't work"],
  ["auth_error=missing_code", "Google sign-in didn't work"],
  ["auth_error=not_configured", "Google sign-in didn't work"],
]) {
  test(`coming back with ${query} is said once`, async ({ page }) => {
    await serve(page, { guest: true, messages: FOUND });
    await page.goto(`/chat?${query}`);
    await expect(page.getByText(title)).toBeVisible();
    await expect(page).toHaveURL(/\/chat$/);
    await page.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByText(title)).toBeHidden();
    await page.reload();
    await expect(page.getByRole("button", { name: /See how to pitch it/ })).toBeVisible();
    await expect(page.getByText(title)).toBeHidden();
  });
}

test("signed in is said by name, and goes when they type", async ({ page }) => {
  await serve(page, { messages: FOUND, stream: [{ type: "text", message: "Sure." }] });
  await page.goto("/chat?signed_in=1");
  await expect(page.getByText("Signed in as Meera Nair")).toBeVisible();
  await expect(page.getByText("This chat is saved to your account.")).toBeVisible();
  await say(page, "thanks");
  await expect(page.getByText("Signed in as Meera Nair")).toBeHidden();
});

test("a dropped resume is said, with a way to attach it again", async ({ page }) => {
  await serve(page, { messages: FOUND });
  await page.goto("/chat?signed_in=1&resume=kept");
  await expect(page.getByText("I'm using the resume saved there")).toBeVisible();
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach it again" }).click();
  await picker;
});

test("nobody is told they are signed in when they are not", async ({ page }) => {
  await serve(page, { guest: true });
  await page.goto("/chat?signed_in=1");
  await expect(emptyChat(page)).toBeVisible();
  await expect(page.getByText("Signed in")).toBeHidden();
});

test("an account that already exists goes back to Google, and says so", async ({ page }) => {
  await serve(page, { guest: true });
  const asked = await holdGoogle(page);
  await page.goto("/chat?auth_error=identity_already_exists");
  await expect(page.getByText("Opening Google")).toBeVisible();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expect(page).toHaveURL(/\/chat$/);
});

test("continue with Google remembers the chat they were in", async ({ page }) => {
  await serve(page, { guest: true, messages: FOUND });
  const asked = await holdGoogle(page);
  await page.goto("/chat?auth_error=access_denied");
  await expect(page.getByRole("button", { name: /See how to pitch it/ })).toBeVisible();
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => sessionStorage.getItem("sh_return_chat"))).toBe("c1");
});

test("a remembered chat that is not theirs gives way to their latest", async ({ page }) => {
  await serve(page, { messages: FOUND });
  await page.addInitScript(() => sessionStorage.setItem("sh_return_chat", "someone-elses"));
  await page.goto("/chat?signed_in=1");
  await expect(page.getByRole("button", { name: /See how to pitch it/ })).toBeVisible();
});

test("sign out asks first, admits a failure, and lands in a guest chat", async ({ page, isMobile }) => {
  await openChat(page, { messages: FOUND, signOutFails: true, emailOn: true });
  await openAccount(page, isMobile);
  await expect(page.getByRole("switch", { name: /Daily email/ })).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Sign out?" });
  await expect(dialog).toContainText("The daily email keeps coming while it's on.");
  await expect(dialog.getByRole("button", { name: "Stay signed in" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await openAccount(page, isMobile);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await expect(dialog).toContainText("you're still signed in");

  await page.evaluate(() => ((window as { __online?: boolean }).__online = true));
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("You're signed out")).toBeVisible();
  await expect(emptyChat(page)).toBeVisible();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});
