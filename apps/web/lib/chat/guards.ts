// What the chat model is not trusted with, checked in code: what it may store
// about the user, and which links its words may carry.

import { stripStrangeLinks, withoutEmDashes } from "@starthunt/core";
import { redactApiKeys } from "@/lib/keys/redact";

const flat = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const bareUrl = (s: string) =>
  flat(s)
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/{1,5}$/, "");

/** People give a name or a link in a line or two. A job post is longer. */
const LONGEST_OWN_MESSAGE = 300;

/**
 * The messages short enough to be the user's own words. Pasted text can tell the
 * model to save something, and a model did on the live site (2026-12-22). The cost
 * of guessing wrong is small: they are asked to send the link by itself.
 */
export function ownWords(messages: readonly string[]): string {
  return messages.filter((m) => m.length <= LONGEST_OWN_MESSAGE).join("\n");
}

/**
 * Whether the user themselves typed this value. It keeps a name or a link out of
 * their profile when the model took it from a tool result, a summary or its own
 * head. `theirWords` comes from ownWords, which leaves pasted documents out.
 */
export function theySaid(value: string, theirWords: string): boolean {
  const words = flat(theirWords);
  const wanted = bareUrl(value);
  if (!wanted) return false;
  if (words.includes(wanted)) return true;
  // "Meera Iyer" from "i'm meera, meera iyer on paper".
  const parts = wanted.split(" ");
  return parts.length > 1 && parts.every((part) => words.includes(part));
}

/** Links we hand out ourselves. */
const OURS = ["console.groq.com"];

/** A reply as it may be shown: no keys, only links we or they know, no em dashes. */
export function safeReply(text: string, allowed: readonly (string | null | undefined)[] = []): string {
  return withoutEmDashes(stripStrangeLinks(redactApiKeys(text), [...OURS, ...allowed.filter((a): a is string => !!a)]));
}
