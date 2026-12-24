// Who gets the daily email, what is in it, and who can turn it off.

import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applications, companies, jobs, profiles, runs, users } from "@/db/schema";
import { renderDigest } from "@/lib/digest/email";
import { runDigest, type Outgoing } from "@/lib/digest/run";
import { digestState, optIn, optOut } from "@/lib/digest/settings";
import { unsubscribeUrl, validToken } from "@/lib/digest/token";
import { db } from "@/lib/db";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
const runMatch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agent/match", async (original) => ({ ...(await original<object>()), runMatch }));

const ME = "77777777-7777-4777-8777-777777777777";
const OTHER = "88888888-8888-4888-8888-888888888888";
const ANON = "99999999-9999-4999-8999-999999999999";
const SECRET = "test-secret";
const SITE = "https://site.example";
const embedding = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0));
const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
const match = {
  title: "New Engineer",
  company: "Acme",
  location: "Pune",
  applyUrl: "https://jobs.example/1",
  score: 82,
  leadProof: "Software Engineer at Ledgerly",
  rationale: "The candidate built billing services.",
};

let sent: Outgoing[] = [];
const run = (extra: Partial<Parameters<typeof runDigest>[0]> = {}) =>
  runDigest({ send: async (m) => void sent.push(m), siteUrl: SITE, secret: SECRET, ...extra });
const sentAt = async (id: string) =>
  (await db.select({ at: users.digestSentAt }).from(users).where(eq(users.id, id)))[0].at;

beforeEach(async () => {
  sent = [];
  runMatch.mockReset().mockResolvedValue([match]);
  await db.execute(sql`truncate users, companies cascade`);
  await db.insert(users).values([
    { id: ME, email: "me@example.com", isAnonymous: false, digestOptedInAt: daysAgo(3) },
    { id: OTHER, email: "other@example.com", isAnonymous: false },
    { id: ANON },
  ]);
  const [profile] = await db
    .insert(profiles)
    .values({
      userId: ME,
      resumePath: "x",
      embedding,
      skills: ["TypeScript"],
      resumeFacts: { yearsOfExperience: 2, isCurrentStudent: false, projects: [], experience: [], education: [] },
    })
    .returning();
  await db
    .insert(runs)
    .values({ userId: ME, profileId: profile.id, roleFocus: "any", filters: { locationPref: "anywhere" } });
  const [{ id: companyId }] = await db.insert(companies).values({ name: "Acme", source: "yc" }).returning();
  await db.insert(jobs).values({
    companyId,
    source: "ashby",
    externalId: "1",
    title: "New Engineer",
    postedAt: daysAgo(1),
    firstSeenAt: daysAgo(1),
    embedding,
  });
});

describe("who is mailed", () => {
  it("only those who turned it on, once per new job", async () => {
    expect(await run()).toEqual({ sent: 1, skipped: 0, failed: 0 });
    expect(sent[0]).toMatchObject({ to: "me@example.com", subject: "1 new job for you" });
    expect(await sentAt(ME)).not.toBeNull();
    expect(sent[0].text).toContain("Lead with: Software Engineer at Ledgerly");
    expect(sent[0].text).not.toContain("candidate");

    // Nothing has been seen since, so nothing is searched or sent.
    runMatch.mockClear();
    expect(await run()).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(runMatch).not.toHaveBeenCalled();
  });

  it("searches for what is new since the last email", async () => {
    await run();
    expect(runMatch.mock.calls[0][1]).toMatchObject({ userId: ME, vectorTopK: 8 });
    expect(runMatch.mock.calls[0][1].firstSeenAfter.getTime()).toBeLessThan(daysAgo(2).getTime());
  });

  it("leaves the window alone on a dry run and after a failure", async () => {
    await run({ record: false });
    expect(await sentAt(ME)).toBeNull();

    expect(await run({ send: async () => Promise.reject(new Error("smtp down")) })).toMatchObject({ failed: 1 });
    expect(await sentAt(ME)).toBeNull();
  });

  it("sends nothing when the search fails", async () => {
    runMatch.mockRejectedValue(new Error("All 1 rerank batch(es) failed."));
    expect(await run()).toEqual({ sent: 0, skipped: 0, failed: 1 });
    expect(sent).toEqual([]);
  });

  it("does not search the same jobs again after finding none good enough", async () => {
    runMatch.mockResolvedValue([]);
    expect(await run()).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(runMatch).toHaveBeenCalledTimes(1);
    expect(await run()).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(runMatch).toHaveBeenCalledTimes(1);
  });

  it("stops searching at the limit", async () => {
    expect(await run({ maxSearches: 0 })).toEqual({ sent: 0, skipped: 1, failed: 0 });
    expect(runMatch).not.toHaveBeenCalled();
  });

  it("reminds of a follow-up once", async () => {
    runMatch.mockResolvedValue([]);
    await db
      .insert(applications)
      .values({ userId: ME, companyName: "Globex", roleTitle: "Developer", nextFollowupAt: daysAgo(1) });
    expect((await run()).sent).toBe(1);
    expect(sent[0].subject).toBe("1 follow-up due");
    expect((await run()).sent).toBe(0);
  });
});

describe("turning it on and off", () => {
  it("is for signed-in accounts, and each only changes its own", async () => {
    expect(await optIn(ANON)).toBe(false);
    expect(await digestState(ANON)).toEqual({ eligible: false, enabled: false });

    expect(await optIn(OTHER)).toBe(true);
    await optOut(OTHER);
    expect(await digestState(OTHER)).toEqual({ eligible: true, enabled: false });
    expect(await digestState(ME)).toEqual({ eligible: true, enabled: true });
  });

  it("forgets the sent time when turned off", async () => {
    await run();
    await optOut(ME);
    expect(await sentAt(ME)).toBeNull();
  });

  it("accepts only our own unsubscribe link for that user", () => {
    const token = new URL(unsubscribeUrl(SITE, ME, SECRET)).searchParams.get("t")!;
    expect(validToken(ME, token, SECRET)).toBe(true);
    expect(validToken(OTHER, token, SECRET)).toBe(false);
    expect(validToken(ME, token, "another-secret")).toBe(false);
    expect(validToken(ME, "", SECRET)).toBe(false);
  });
});

describe("the email", () => {
  const email = renderDigest({
    jobs: [{ ...match, title: '<img src=x onerror="a">', applyUrl: "javascript:alert(1)", why: "one \u2014 two" }],
    followups: [],
    siteUrl: SITE,
    unsubscribeUrl: `${SITE}/u`,
  });

  it("escapes what strangers wrote and links only the web", () => {
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).not.toContain("javascript:");
    expect(email.text).not.toContain("javascript:");
  });

  it("has no em dashes and always a way out", () => {
    expect(email.text + email.html + email.subject).not.toContain("\u2014");
    expect(email.text).toContain(`${SITE}/u`);
  });
});

describe("the email's parts", () => {
  const due = { title: "Backend Engineer", company: "Acme", appliedAt: new Date("2026-12-11T23:30:00Z") };
  const full = renderDigest({ jobs: [{ ...match, why: "Lead with: your API work" }], followups: [due], siteUrl: SITE, unsubscribeUrl: `${SITE}/u` });
  const onlyDue = renderDigest({ jobs: [], followups: [due, due], siteUrl: SITE, unsubscribeUrl: `${SITE}/u` });

  it("says the match and what to lead with, and when they applied", () => {
    for (const part of [full.html, full.text]) {
      expect(part).toContain("Lead with: your API work");
      expect(part).toContain("You applied on 11 December.");
    }
    expect(full.text).toMatch(/\d+% match\. Lead with/);
  });

  it("sends people to the chat, with the logo as a picture mail apps can show", () => {
    expect(full.html).toContain(`href="${SITE}/chat"`);
    expect(full.html).toContain("See them in the chat");
    expect(full.html).toContain(`src="${SITE}/email-seal.png"`);
    expect(full.html).toContain(`href="${SITE}/privacy"`);
  });

  it("reads as a reminder when there are only follow-ups", () => {
    expect(onlyDue.subject).toBe("2 follow-ups due");
    expect(onlyDue.html).toContain("2 follow-ups due today");
    expect(onlyDue.html).toContain("Write the follow-ups");
    expect(onlyDue.html).not.toContain("Time to follow up");
  });
});

describe("the unsubscribe link", () => {
  it("asks on GET and turns it off on POST", async () => {
    vi.stubEnv("DIGEST_SECRET", SECRET);
    const { GET, POST } = await import("@/app/api/digest/unsubscribe/route");
    const url = unsubscribeUrl(SITE, ME, SECRET);

    const ask = await GET(new Request(url));
    expect(ask.status).toBe(200);
    expect(await ask.text()).toContain('<form method="post"');
    expect((await digestState(ME)).enabled).toBe(true);

    expect((await POST(new Request(url.replace(ME, OTHER), { method: "POST" }))).status).toBe(400);
    expect((await POST(new Request(url, { method: "POST" }))).status).toBe(200);
    expect((await digestState(ME)).enabled).toBe(false);
    vi.unstubAllEnvs();
  });
});
