// What /api/chat sends the browser, one JSON object per line, and how a reply is
// released while it is still being written.

import type { RankedMatch } from "./types";

/** A button under the newest reply. Chosen by code, never by the model. */
export type ChatAction = "attach-resume" | "remote-only" | "sign-in";

/**
 * The longest message taken. About 3,000 tokens: a model gets 8,000 a minute, and
 * a turn's instructions and tools are 2,800 of them (docs/NUMBERS.md).
 */
export const MAX_MESSAGE_CHARS = 12_000;

export type ChatEvent =
  | { type: "conversation"; conversationId: string }
  /** What a search is doing right now. Each one replaces the one before. */
  | { type: "step"; message: string }
  | { type: "text-delta"; delta: string }
  /** Take back the words streamed so far: the model went on to do something else. */
  | { type: "text-drop" }
  /** The whole reply, checked. It replaces whatever was streamed. */
  | { type: "text"; message: string; cut?: boolean; stopped?: boolean }
  | { type: "jobs"; jobs: RankedMatch[] }
  | { type: "meme"; url: string; alt?: string; caption?: string; memeId?: string }
  | { type: "actions"; actions: ChatAction[] }
  /** `retry` when their message was stored, so it can be answered again. */
  | { type: "error"; message: string; retry?: boolean };

const isSpace = (char: string) => /\s/.test(char);

// Everything before the last run of spaces: the word still being written stays
// back. Walked by hand, as a regex for this takes quadratic time on long blanks.
function wholeWords(text: string): string {
  let end = text.length;
  while (end > 0 && !isSpace(text[end - 1])) end--;
  while (end > 0 && isSpace(text[end - 1])) end--;
  return text.slice(0, end);
}

/**
 * Turns a model's fragments into text that is safe to show. Only whole words are
 * released: a link or a key has no space in it, so `clean` always sees all of one
 * before any of it is shown.
 */
export function createReleaser(clean: (text: string) => string) {
  let raw = "";
  let sent = "";
  const release = (upTo: string): string => {
    const next = clean(upTo);
    // What was shown cannot be changed from here; the final text event does that.
    if (!next.startsWith(sent)) return "";
    const fresh = next.slice(sent.length);
    sent = next;
    return fresh;
  };
  return {
    /** The words this fragment completed, or "". */
    push(delta: string): string {
      raw = (raw + delta).trimStart();
      return release(wholeWords(raw));
    },
    /** The rest, once nothing more is coming. */
    flush: (): string => release(raw.trimEnd()),
    reset() {
      raw = "";
      sent = "";
    },
    get sent() {
      return sent;
    },
  };
}
