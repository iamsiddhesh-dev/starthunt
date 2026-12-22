// What the chat model is not trusted with, checked in code: what it may store
// about the user, and which links its words may carry.

import { stripStrangeLinks } from "@starthunt/core";
import { redactApiKeys } from "@/lib/keys/redact";

const flat = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const bareUrl = (s: string) =>
  flat(s)
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/{1,5}$/, "");

/**
 * Whether the user themselves typed this value. It keeps a name or a link out of
 * their profile when the model took it from a tool result, a summary or its own
 * head. It does NOT help when they pasted the text that asks for it: that is the
 * prompt's job, and eval/injection measures how well it does it.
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

/** A reply as it may be shown: no keys, and only links we or they know. */
export function safeReply(text: string, allowed: readonly (string | null | undefined)[] = []): string {
  return stripStrangeLinks(redactApiKeys(text), [...OURS, ...allowed.filter((a): a is string => !!a)]);
}
