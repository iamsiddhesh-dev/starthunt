// The product writes in sentence case: its own lines, and the examples the chat
// model imitates.

import { topMatchesLine } from "@starthunt/core";
import { SYSTEM_PROMPT, QUESTIONS } from "@starthunt/llm/prompts";
import { describe, expect, it, vi } from "vitest";
import { UNANSWERED } from "@/components/chat/thread";
import { uploadProblem } from "@/components/chat/words";
import { agentErrorMessage } from "@/lib/chat/errors";
import { quotaMessage } from "@/lib/usage/quota";
import { siteBusyMessage, tokenBudgetMessage } from "@/lib/usage/tokens";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/report", () => ({ reportError: () => {} }));

vi.spyOn(console, "error").mockImplementation(() => {});

/** A capital or a number first, and no sentence after a full stop in lowercase. */
function expectSentenceCase(line: string) {
  expect(line).toMatch(/^[A-Z0-9]/);
  expect(line).not.toMatch(/[.?!] [a-z]/);
  expect(line).not.toMatch(/\bi('m|'ll|'ve)?\b/);
}

const job = { title: "Backend Engineer", company: "Acme" };
const timeout = Object.assign(new Error("aborted"), { name: "TimeoutError" });

describe("sentence case", () => {
  it.each([
    ["a guest's search limit", quotaMessage("search", true)],
    ["a guest's message limit", quotaMessage("chat_turn", true)],
    ["a signed-in search limit", quotaMessage("search", false)],
    ["a signed-in message limit", quotaMessage("chat_turn", false)],
    ["a guest's model time", tokenBudgetMessage(true)],
    ["signed-in model time", tokenBudgetMessage(false)],
    ["a busy site", siteBusyMessage()],
    ["a turn that timed out", agentErrorMessage(timeout, "test")],
    ["a turn that broke", agentErrorMessage(new Error("boom"), "test")],
    ["a reply that never came", UNANSWERED],
    ["one match", topMatchesLine([job])],
    ["two matches", topMatchesLine([job, job])],
    ["a file too big", uploadProblem("too-big")],
  ])("%s", (_, line) => {
    expectSentenceCase(line);
  });

  it("in every example reply the model is shown", () => {
    const examples = [...`${SYSTEM_PROMPT}\n${QUESTIONS}`.matchAll(/(?:good:|hinglish:) "([^"]+)"/g)].map((m) => m[1]);
    expect(examples.length).toBeGreaterThan(5);
    for (const example of examples) expect(example).toMatch(/^[A-Z0-9]/);
  });
});
