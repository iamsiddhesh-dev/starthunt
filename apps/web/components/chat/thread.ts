// What is on screen in a thread, and how each event from /api/chat changes it.
// Pure, so it is tested without a browser (tests/chat-thread.test.ts).

import type { ChatAction, ChatEvent } from "@starthunt/core";
import type { ChatMessage, RankedMatch } from "./types";

export interface ThreadState {
  messages: ChatMessage[];
  /** The reply being written, drawn after everything else. */
  draft: string;
  /** What the turn has done so far, the newest last. All but the newest are finished. */
  steps: string[];
  /** Buttons under the newest reply, until they say something else. */
  actions: ChatAction[];
  /** For the ids of messages made here. */
  next: number;
}

export const emptyThread: ThreadState = { messages: [], draft: "", steps: [], actions: [], next: 1 };

/** A message as /api/conversations/:id returns it. */
export interface StoredMessage {
  id: string;
  role: "user" | "assistant";
  kind: "text" | "jobs" | "meme";
  text: string;
  jobs?: RankedMatch[];
  imageUrl?: string;
  imageAlt?: string;
  cut?: boolean;
  stopped?: boolean;
}

export interface RunningTurn {
  text: string;
  step: string | null;
}

export type ThreadAction =
  | ChatEvent
  /** What they sent, as their bubble shows it. */
  | { type: "said"; text: string }
  /** A line of ours that no server sent, e.g. that the connection dropped. */
  | { type: "note"; text: string; retry: boolean }
  /** A file of theirs that could not be taken. Nothing is sent for it. */
  | { type: "upload-failed"; text: string; signIn: boolean }
  /** The stored thread, and the turn still being answered if there is one. */
  | { type: "loaded"; messages: StoredMessage[]; running: RunningTurn | null };

export const UNANSWERED = "My reply to that never made it. Try again?";

// "Reading the 24 closest jobs", then "read 8 of 24 jobs": one line that counts up.
const COUNTING = /^read(ing)? /i;

function took(steps: string[], step: string): string[] {
  const last = steps.at(-1);
  const counting = last !== undefined && COUNTING.test(last) && COUNTING.test(step);
  return [...(counting ? steps.slice(0, -1) : steps), step];
}

function push(state: ThreadState, message: Omit<ChatMessage, "id">): ThreadState {
  // Only the newest message can offer to be tried again.
  const earlier = state.messages.map((m) => (m.retry ? { ...m, retry: false } : m));
  return { ...state, messages: [...earlier, { id: `m${state.next}`, ...message }], next: state.next + 1 };
}

function load(state: ThreadState, stored: StoredMessage[], running: RunningTurn | null): ThreadState {
  const messages: ChatMessage[] = stored.map((m, i) => ({
    id: m.id,
    role: m.role === "assistant" ? "agent" : "user",
    kind: m.kind,
    text: m.text || undefined,
    jobs: m.jobs,
    imageUrl: m.imageUrl,
    imageAlt: m.imageAlt,
    cut: m.cut,
    stopped: m.stopped,
    retry: !running && !!m.cut && i === stored.length - 1,
  }));
  const loaded = { ...state, messages, draft: running?.text ?? "", steps: running?.step ? [running.step] : [], actions: [] };
  const end = messages.at(-1);
  // Every turn ends in words from the agent. Anything else last, with nothing
  // running, means they never came.
  if (running || !end || (end.role === "agent" && end.kind === "text")) return loaded;
  return push(loaded, { role: "agent", kind: "text", text: UNANSWERED, retry: true });
}

export function reduceThread(state: ThreadState, action: ThreadAction): ThreadState {
  switch (action.type) {
    case "said":
      return push({ ...state, draft: "", steps: [], actions: [] }, { role: "user", kind: "text", text: action.text });
    case "step":
      return { ...state, steps: took(state.steps, action.message) };
    case "text-delta":
      return { ...state, draft: state.draft + action.delta, steps: [] };
    case "text-drop":
      return { ...state, draft: "" };
    case "jobs":
      // A search that found nothing has no card to show.
      if (!action.jobs.length) return { ...state, steps: [] };
      return push({ ...state, steps: [] }, { role: "agent", kind: "jobs", jobs: action.jobs });
    case "meme":
      return push(state, {
        role: "agent",
        kind: "meme",
        imageUrl: action.url,
        imageAlt: action.alt,
        text: action.caption,
      });
    case "text":
      return push(
        { ...state, draft: "", steps: [] },
        { role: "agent", kind: "text", text: action.message, cut: action.cut, stopped: action.stopped, retry: action.cut },
      );
    case "error":
      // Already in the agent's voice (lib/chat/errors.ts), so shown as it is.
      return push(
        { ...state, draft: "", steps: [] },
        { role: "agent", kind: "text", text: action.message, retry: action.retry },
      );
    case "note":
      return push({ ...state, draft: "", steps: [] }, { role: "agent", kind: "text", text: action.text, retry: action.retry });
    case "upload-failed":
      return push(state, { role: "agent", kind: "text", text: action.text, upload: { signIn: action.signIn } });
    case "loaded":
      return load(state, action.messages, action.running);
    case "actions":
      return { ...state, actions: action.actions };
    case "conversation":
      return state;
  }
}

/**
 * The order messages are drawn in. Cards are stored, and arrive, before the
 * words about them; on screen the words lead. The reply still being written
 * takes its place the same way.
 */
export function arrange(messages: ChatMessage[], draft: string): ChatMessage[] {
  const list: ChatMessage[] = draft ? [...messages, { id: "draft", role: "agent", kind: "text", text: draft }] : [...messages];
  for (let i = 0; i < list.length; i++) {
    if (list[i].kind !== "jobs") continue;
    let j = i + 1;
    while (j < list.length && list[j].role === "agent" && list[j].kind !== "text") j++;
    if (j < list.length && list[j].role === "agent") {
      const [words] = list.splice(j, 1);
      list.splice(i, 0, words);
      i++;
    }
  }
  return list;
}
