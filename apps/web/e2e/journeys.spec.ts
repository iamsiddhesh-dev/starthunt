import { expect, test } from "@playwright/test";
import { FOUND, JOBS, openChat, say, serve } from "./fake";

// Uncaught errors fail a test whatever it was checking.
const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test("privacy and terms open from the tiger, without the leap", async ({ page }) => {
  await serve(page);
  for (const name of ["Privacy", "Terms"]) {
    await page.goto("/");
    await page.getByRole("navigation", { name: "More" }).getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${name.toLowerCase()}$`));
  }
  await page.getByRole("link", { name: "Open the chat" }).click();
  await expect(page.getByRole("heading", { name: /Show me your resume/ })).toBeVisible();
});

test("a tap before the page's code has loaded still opens the chat", async ({ page }) => {
  await serve(page);
  let arrive = () => {};
  const code = new Promise<void>((resolve) => (arrive = resolve));
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await code;
    // The page that asked may be gone by now.
    await route.continue().catch(() => {});
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("link", { name: /start hunt/ }).click();
  await expect(page).toHaveURL(/\/chat$/);
  arrive();
  await expect(page.getByRole("heading", { name: /Show me your resume/ })).toBeVisible();
});

test("the first screen leads into the chat", async ({ page }) => {
  await serve(page);
  await page.goto("/");
  await expect(page.getByAltText(/woodcut-style tiger/)).toBeVisible();
  await page.getByRole("link", { name: /start hunt/ }).click();
  await expect(page.getByRole("heading", { name: /Show me your resume/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Attach resume", exact: true })).toBeVisible();
});

test("search, open a job, draft a message and mark it applied", async ({ page }) => {
  await openChat(page, {
    stream: [
      { type: "step", message: "Looking through the job database" },
      { type: "jobs", jobs: JOBS },
      { type: "text", message: "6 roles worth a look. I'd start with this one." },
      { type: "actions", actions: ["remote-only"] },
    ],
  });
  await say(page, "find me frontend roles");

  const words = page.getByText("6 roles worth a look");
  const card = page.getByRole("button", { name: /See how to pitch it/ });
  await expect(card).toContainText("86% match");
  // The words lead into the cards.
  expect((await words.boundingBox())!.y).toBeLessThan((await card.boundingBox())!.y);
  await expect(page.getByRole("button", { name: "Show 1 more" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remote only" })).toBeVisible();

  await card.click();
  const panel = page.getByRole("complementary", { name: "Job details" });
  await expect(panel).toContainText("Lead with this");
  await expect(panel.getByRole("link", { name: "Apply on their site" })).toHaveAttribute("href", "https://example.com/apply");

  await panel.getByRole("button", { name: "Draft a message" }).click();
  await expect(panel.getByText("Application: Frontend Engineer")).toBeVisible();
  await panel.getByRole("tab", { name: "LinkedIn" }).click();
  await expect(panel).toContainText("of 300 characters");
  await panel.getByRole("button", { name: "Back to the job" }).click();

  await panel.getByRole("button", { name: "Mark applied" }).click();
  await expect(panel.getByRole("button", { name: "Applied" })).toBeDisabled();
  await panel.getByRole("button", { name: "Close job" }).click();
  await expect(panel).toBeHidden();
  await expect(card).toContainText("Applied");
});

test("Escape closes a job and gives the keyboard back", async ({ page }) => {
  await openChat(page, { messages: FOUND });
  const card = page.getByRole("button", { name: /See how to pitch it/ });
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Close job" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary", { name: "Job details" })).toBeHidden();
  await expect(card).toBeFocused();
});

test("a guest at a limit is offered sign-in", async ({ page }) => {
  await openChat(page, {
    guest: true,
    stream: [
      { type: "error", message: "That's your free search for today." },
      { type: "actions", actions: ["sign-in"] },
    ],
  });
  await say(page, "find me backend roles");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});

test("a reply that never arrives can be asked for again", async ({ page }) => {
  await openChat(page, { stream: [] });
  await say(page, "hello");
  await expect(page.getByText("connection dropped")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a resume too big to send is refused on the spot", async ({ page }) => {
  await openChat(page);
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "big.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(4.2 * 1024 * 1024) });
  await expect(page.getByText("over 4 MB")).toBeVisible();
  await expect(page.getByRole("button", { name: "Attach another file" })).toBeVisible();
});

test("delete stays locked until the phrase is typed", async ({ page, isMobile }) => {
  await openChat(page, { guest: true });
  if (isMobile) {
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("button", { name: "Not signed in" }).click();
  } else {
    await page.getByRole("button", { name: "Account", exact: true }).click();
  }
  await page.getByRole("button", { name: "Delete my data" }).click();
  const confirm = page.getByRole("button", { name: "Delete everything" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/to confirm/).fill("delete everything");
  await expect(confirm).toBeEnabled();
});

test("nothing moves for someone who asked for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openChat(page, { messages: FOUND });
  await expect(page.getByRole("button", { name: /See how to pitch it/ })).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test("the icons, the manifest and the link picture are served", async ({ page, request }) => {
  await serve(page);
  await page.goto("/");
  const links = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"], meta[property="og:image"]')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("href") ?? n.getAttribute("content")!));
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.start_url).toBe("/chat");
  expect(links.length).toBeGreaterThanOrEqual(4);

  for (const link of [...links, ...manifest.icons.map((i: { src: string }) => i.src), "/seal.svg"]) {
    // The picture's address is written with the live site's name.
    const { pathname, search } = new URL(link, "http://localhost");
    expect((await request.get(pathname + search)).status(), link).toBe(200);
  }
});

for (const [path, title, listed, says] of [
  ["/", "startHunt: startup jobs that fit your resume", true, /job-search agent/],
  ["/chat", "Chat · startHunt", false, /job-search agent/],
  ["/how-it-works", "How it works · startHunt", true, /From your resume to a drafted message/],
  ["/privacy", "Privacy · startHunt", true, /What startHunt keeps/],
  ["/terms", "Terms · startHunt", true, /rules for using startHunt/],
] as const) {
  test(`${path} says what it is to a search and to a shared link`, async ({ page, request }) => {
    await serve(page);
    await page.goto(path);
    await expect(page).toHaveTitle(title);
    await expect(page.locator("title")).toHaveCount(1);

    const description = page.locator('meta[name="description"]');
    await expect(description).toHaveCount(1);
    await expect(description).toHaveAttribute("content", says);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`^https://starthunt-live\\.vercel\\.app${path === "/" ? "/?" : path}$`),
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", title);
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute("content", "startHunt");
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#07070a");
    await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(listed ? 0 : 1);

    const picture = new URL((await page.locator('meta[property="og:image"]').getAttribute("content"))!);
    expect((await request.get(picture.pathname + picture.search)).status()).toBe(200);
  });
}

test("a crawler is told what to read", async ({ request }) => {
  // Losing this would take the site's ownership away from us at Google.
  expect(await (await request.get("/")).text()).toContain('name="google-site-verification"');
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /api/");
  expect(robots).toContain("Sitemap: https://starthunt-live.vercel.app/sitemap.xml");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  for (const path of ["/", "/how-it-works", "/privacy", "/terms"]) expect(sitemap).toContain(`<loc>https://starthunt-live.vercel.app${path}</loc>`);
});

test("the contents of a long page stay put, follow the reading and jump", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone has no list beside the page");
  await serve(page);
  await page.goto("/privacy");
  const list = page.getByRole("navigation", { name: "On this page" });
  const marked = list.locator('[aria-current="location"]');
  const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
  await expect(marked).toHaveText("Who runs this");

  await list.getByRole("link", { name: "Cookies" }).click();
  await expect(page).toHaveURL(/#cookies$/);
  await expect.poll(() => top("#cookies")).toBeCloseTo(32, 0);
  await expect(marked).toHaveText("Cookies");
  // The list has not moved off with the page.
  await expect.poll(async () => (await list.boundingBox())!.y).toBeCloseTo(32, 0);
  // Nothing in it overflows, which would bring a scrollbar.
  expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // Their own scrolling moves the marker.
  await page.mouse.wheel(0, -600);
  await expect(marked).not.toHaveText("Cookies");
  await page.mouse.wheel(0, 20_000);
  await expect(marked).toHaveText("Changes");

  // A part near the end cannot reach the top, and stays marked all the same.
  await list.getByRole("link", { name: "Your choices" }).click();
  await expect(marked).toHaveText("Your choices");
});
