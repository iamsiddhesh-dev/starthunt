// Phase 1a: a search ends the turn. The cards are the answer and the line under
// them is built from the results, so no further model step re-sends the whole
// prompt plus the results.

import { describe, expect, it, vi } from "vitest";
import { buildContextMessage, buildSystemPrompt, buildTools, runChatTurn, type ToolContext } from "@/lib/chat/agent";
import { topMatchesLine } from "@/lib/chat/top-matches";
import { streamingModel } from "./helpers/model";

const profileRow = {
  id: "p1",
  userId: "u1",
  name: "Aarav",
  seniority: "junior",
  skills: ["TypeScript"],
  projects: [],
  resumeFacts: { name: "Aarav" },
  resumePath: "x",
  github: null,
  embedding: [0.1],
};

vi.mock("@/lib/db", () => {
  const chain = { from: () => chain, where: () => chain, limit: async () => [profileRow] };
  return { db: { select: () => chain } };
});
vi.mock("@/lib/agent/build-profile", () => ({ buildMatchProfileFromRow: () => ({}) }));
vi.mock("@/lib/applications", () => ({
  getExcludedJobIds: async () => [],
  listApplications: async () => [],
  listDueFollowups: async () => [],
  markApplied: async () => ({}),
}));
vi.mock("@/lib/usage/quota", () => ({
  consume: async () => ({ allowed: true, used: 1, limit: 20, exempt: false }),
  refund: async () => {},
  quotaMessage: () => "",
}));
vi.mock("@/lib/usage/tokens", () => ({ siteBusyBlocks: async () => false, siteBusyMessage: () => "" }));

const jobs = [
  { title: "Backend Engineer", company: "Ledgerly", matchId: "m1" },
  { title: "Platform Engineer", company: "Kitebase", matchId: "m2" },
];
vi.mock("@/lib/agent/match", () => ({ runMatch: async () => jobs }));
vi.mock("@/lib/agent/persist", () => ({ persistRun: async () => jobs }));

let modelCalls = 0;
const model = streamingModel(() => {
  modelCalls++;
  return [
    {
      type: "tool-call",
      toolName: "searchJobs",
      input: { roleFocus: "backend", locationPref: "anywhere", teamSizeBucket: "any" },
    },
  ];
});
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  chatModelChain: () => [{ model, provider: "groq", keyId: "k1" }],
}));

describe("a search turn", () => {
  it("ends after the search with the line built from the results", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await runChatTurn({
      history: [{ role: "user", content: "search now" }],
      emit: () => {},
      userId: "u1",
      isAnonymous: false,
    });
    expect(modelCalls).toBe(1);
    expect(result.text).toBe(topMatchesLine(jobs));
    expect(result.jobs).toHaveLength(2);
  });
});

describe("prompt caching", () => {
  const ctx = { userId: "u", emit: () => {}, collectedJobs: [], sentMemeThisTurn: false, recentMemeIds: [], isAnonymous: true } as ToolContext;

  it("keeps the system prompt free of anything per-user or per-conversation", () => {
    const gate = { canSearch: true, hasSearched: true };
    const system = buildSystemPrompt(buildTools(ctx, gate), gate);
    expect(system).toBe(buildSystemPrompt(buildTools({ ...ctx, userId: "other" }, gate), gate));
    expect(system).not.toContain("EARLIER IN THIS CONVERSATION");
  });

  it("puts the summary and the profile in the first message instead", () => {
    const note = buildContextMessage({ hasProfile: false }, "they want remote roles");
    expect(note).toContain('"hasProfile":false');
    expect(note).toContain("they want remote roles");
  });
});
