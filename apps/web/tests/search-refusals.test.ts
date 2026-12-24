// When a search does not run, the user reads why in our words. Asked to phrase
// it, a model once said it had found jobs when the search had failed.

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { profiles, users } from "@/db/schema";
import { runMatch } from "@/lib/agent/match";
import { buildTools, runChatTurn, type ToolContext } from "@/lib/chat/agent";
import { db } from "@/lib/db";
import { consume, quotaMessage, refund } from "@/lib/usage/quota";
import { siteBusyBlocks, siteBusyMessage } from "@/lib/usage/tokens";
import { streamingModel } from "./helpers/model";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
vi.mock("@/lib/usage/quota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/quota")>()),
  consume: vi.fn(),
  refund: vi.fn(),
}));
vi.mock("@/lib/usage/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/tokens")>()),
  siteBusyBlocks: vi.fn(),
}));
vi.mock("@/lib/agent/match", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent/match")>()),
  runMatch: vi.fn(),
}));

const MODELS_WORDS = "found a handful of gigs for you";
// Searches when it has tools; without them it is being asked for a closing line.
const model = streamingModel(({ tools }) =>
  tools?.length
    ? [{ type: "tool-call", toolName: "searchJobs", input: { roleFocus: "backend", locationPref: "local", teamSizeBucket: "any" } }]
    : [{ type: "text", text: MODELS_WORDS }],
);
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  chatModelChain: () => [{ model, provider: "groq", keyId: "k1" }],
}));

const USER = "11111111-1111-4111-8111-111111111111";
const allowed = (ok: boolean) => ({ allowed: ok, used: 1, limit: 1, exempt: false }) as Awaited<ReturnType<typeof consume>>;

const reply = async () =>
  (
    await runChatTurn({
      history: [{ role: "user", content: "search now" }],
      emit: () => {},
      userId: USER,
      isAnonymous: true,
    })
  ).text;

beforeAll(async () => {
  await db.insert(users).values({ id: USER });
  await db.insert(profiles).values({
    userId: USER,
    name: "Aarav",
    resumeFacts: { name: "Aarav" },
    embedding: [1, ...Array<number>(1023).fill(0)],
  });
});

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(siteBusyBlocks).mockResolvedValue(false);
  vi.mocked(consume).mockResolvedValue(allowed(true));
  vi.mocked(runMatch).mockResolvedValue([]);
});

describe("a search that does not run", () => {
  it("says the site's free time is nearly used up", async () => {
    vi.mocked(siteBusyBlocks).mockResolvedValue(true);
    expect(await reply()).toBe(siteBusyMessage());
  });

  it("says their searches for today are used up", async () => {
    vi.mocked(consume).mockResolvedValue(allowed(false));
    expect(await reply()).toBe(quotaMessage("search", true));
  });

  it("says the search hit a snag, without the raw error", async () => {
    vi.mocked(runMatch).mockRejectedValue(new Error("Failed query: select secret"));
    expect(await reply()).toMatch(/^The search itself hit a snag/);
  });

  // The route decides what a stopped or timed out turn hands back.
  it("ends with the turn, and leaves the charge to the route", async () => {
    vi.mocked(refund).mockClear();
    const turn = new AbortController();
    vi.mocked(runMatch).mockImplementation(async (_profile, opts) => {
      turn.abort(new Error("stopped"));
      opts.signal?.throwIfAborted();
      return [];
    });
    await expect(
      runChatTurn({
        history: [{ role: "user", content: "search now" }],
        emit: () => {},
        userId: USER,
        isAnonymous: true,
        signal: turn.signal,
      }),
    ).rejects.toThrow("stopped");
    expect(refund).not.toHaveBeenCalled();
  });

  // The tool is not offered without a profile, so this one is called directly.
  it("asks for something to match against when there is no profile", async () => {
    const ctx: ToolContext = {
      userId: "22222222-2222-4222-8222-222222222222",
      emit: () => {},
      collectedJobs: [],
      sentMemeThisTurn: false,
      recentMemeIds: [],
      isAnonymous: true,
    };
    await buildTools(ctx, { canSearch: true, hasSearched: false }).searchJobs.execute!(
      { roleFocus: "backend", locationPref: "local", teamSizeBucket: "any" },
      { toolCallId: "1", messages: [], context: undefined },
    );
    expect(ctx.fixedReply).toMatch(/^I need something to match against/);
  });
});

describe("a search that ran and found nothing", () => {
  it("is left to the model to put into words", async () => {
    expect(await reply()).toBe(MODELS_WORDS);
  });
});
