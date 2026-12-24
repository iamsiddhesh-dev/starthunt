// How each event from /api/chat changes what is on screen.

import { describe, expect, it } from "vitest";
import { arrange, emptyThread, reduceThread, UNANSWERED, type StoredMessage, type ThreadAction } from "@/components/chat/thread";

const play = (...actions: ThreadAction[]) => actions.reduce(reduceThread, emptyThread);
const shown = (state: ReturnType<typeof play>) => state.messages.map((m) => [m.role, m.kind, m.text]);
const stored = (role: "user" | "assistant", text: string, more: Partial<StoredMessage> = {}): StoredMessage => ({
  id: text,
  role,
  kind: "text",
  text,
  ...more,
});
const card = { jobId: "1" } as never;

describe("a turn", () => {
  it("builds the reply from its words and ends with the checked text", () => {
    const writing = play({ type: "said", text: "hi" }, { type: "text-delta", delta: "hey" }, { type: "text-delta", delta: " there" });
    expect(writing.draft).toBe("hey there");
    const done = reduceThread(writing, { type: "text", message: "hey there you" });
    expect(done.draft).toBe("");
    expect(shown(done)).toEqual([
      ["user", "text", "hi"],
      ["agent", "text", "hey there you"],
    ]);
  });

  it("takes back words and shows what a search is doing", () => {
    const state = play({ type: "text-delta", delta: "let me look" }, { type: "text-drop" }, { type: "step", message: "read 8 of 24 jobs" });
    expect(state).toMatchObject({ draft: "", steps: ["read 8 of 24 jobs"], messages: [] });
  });

  it("puts cards before the reply about them, and draws none for an empty search", () => {
    const state = play(
      { type: "step", message: "reading" },
      { type: "jobs", jobs: [] },
      { type: "jobs", jobs: [card] },
      { type: "text", message: "one there" },
    );
    expect(state.messages.map((m) => m.kind)).toEqual(["jobs", "text"]);
    expect(state.steps).toEqual([]);
  });

  it("offers to try again after a cut reply, and only on the newest message", () => {
    const cut = play({ type: "said", text: "hi" }, { type: "text", message: "half", cut: true });
    expect(cut.messages.at(-1)).toMatchObject({ cut: true, retry: true });
    const next = reduceThread(cut, { type: "said", text: "and?" });
    expect(next.messages.filter((m) => m.retry)).toEqual([]);
  });

  it("marks a reply they stopped, and does not offer it again", () => {
    const stopped = play({ type: "said", text: "hi" }, { type: "text", message: "half", stopped: true }).messages.at(-1);
    expect(stopped).toMatchObject({ stopped: true });
    expect(stopped?.retry).toBeFalsy();
  });

  it("offers no second try for a refusal", () => {
    expect(play({ type: "error", message: "that's today's limit" }).messages[0].retry).toBeUndefined();
    expect(play({ type: "error", message: "glitch", retry: true }).messages[0].retry).toBe(true);
  });
});

describe("search steps", () => {
  it("keeps the finished ones and counts the jobs on one line", () => {
    const state = play(
      ...["Looking through the job database", "Reading the 24 closest jobs", "Read 8 of 24 jobs", "Checking the apply links"].map(
        (message) => ({ type: "step", message }) as const,
      ),
    );
    expect(state.steps).toEqual(["Looking through the job database", "Read 8 of 24 jobs", "Checking the apply links"]);
  });

  it("starts empty again with their next message", () => {
    expect(play({ type: "step", message: "reading" }, { type: "said", text: "stop" }).steps).toEqual([]);
  });
});

describe("the order on screen", () => {
  const kinds = (state: ReturnType<typeof play>, draft = state.draft) =>
    arrange(state.messages, draft).map((m) => (m.kind === "jobs" ? "jobs" : m.text));

  it("puts the words above their cards, also while they are being written", () => {
    const found = play({ type: "said", text: "search" }, { type: "jobs", jobs: [card] });
    expect(kinds(found)).toEqual(["search", "jobs"]);
    expect(kinds(found, "two so")).toEqual(["search", "two so", "jobs"]);
    expect(kinds(reduceThread(found, { type: "text", message: "two here" }))).toEqual(["search", "two here", "jobs"]);
  });

  it("keeps a later turn's words where they are", () => {
    const state = play(
      { type: "jobs", jobs: [card] },
      { type: "text", message: "one there" },
      { type: "said", text: "thanks" },
      { type: "text", message: "any time" },
    );
    expect(kinds(state)).toEqual(["one there", "jobs", "thanks", "any time"]);
  });
});

describe("a file that was not taken", () => {
  it("says why, without sending anything", () => {
    const state = play({ type: "upload-failed", text: "too big", signIn: false });
    expect(state.messages.at(-1)).toMatchObject({ role: "agent", text: "too big", upload: { signIn: false } });
  });
});

describe("buttons", () => {
  it("stay under the reply until they say something else", () => {
    const offered = play({ type: "text", message: "hi" }, { type: "actions", actions: ["attach-resume"] });
    expect(offered.actions).toEqual(["attach-resume"]);
    expect(reduceThread(offered, { type: "said", text: "ok" }).actions).toEqual([]);
  });
});

describe("a stored thread", () => {
  it("shows the turn still being written", () => {
    const state = play({ type: "loaded", messages: [stored("user", "hi")], running: { text: "so far", step: null } });
    expect(state.draft).toBe("so far");
    expect(shown(state)).toEqual([["user", "text", "hi"]]);
  });

  it("says so when their message never got a reply", () => {
    const state = play({ type: "loaded", messages: [stored("user", "hi")], running: null });
    expect(state.messages.at(-1)).toMatchObject({ text: UNANSWERED, retry: true });
  });

  it("says so when cards or a meme were the last thing to arrive", () => {
    for (const kind of ["jobs", "meme"] as const) {
      const state = play({
        type: "loaded",
        messages: [stored("user", "hi"), stored("assistant", "", { id: kind, kind })],
        running: null,
      });
      expect(state.messages.at(-1)).toMatchObject({ text: UNANSWERED, retry: true });
    }
  });

  it("offers to try again when it ends on a cut reply", () => {
    const state = play({ type: "loaded", messages: [stored("user", "hi"), stored("assistant", "half", { cut: true })], running: null });
    expect(state.messages.at(-1)?.retry).toBe(true);
  });
});
