// Compacts the older part of a chat transcript into a short factual note, so a
// long-running conversation's per-turn token cost stays flat instead of
// growing with every message (the chat route was resending the whole thread
// every turn, which compounds quickly on an 8000 TPM key).
//
// ROLLING, since Phase B. The stateless version summarized every message older
// than the raw window on every single turn and then threw the result away — at
// turn 40 that is a fresh summary of 28 messages, every turn, competing with
// the reply itself for the same 8k TPM budget. Now the summary is stored on the
// conversation and only the newly fallen-out messages are folded in, which is
// roughly 3 calls over a 40-turn conversation instead of 28.
//
// Deliberately plain text, not extractStructured: a summary is prose, not
// something a downstream caller parses, and reusing the chat model chain here
// keeps it on the same (cheap, tool-capable) keys as the conversation itself
// rather than spending a separate task's budget.

import { generateText, type ModelMessage } from "ai";
import { chatModelChain, isKeyRejected } from "@/lib/llm";
import { runAttempt, withTask } from "@/lib/llm/usage";
import { EXTEND_PROMPT, SUMMARIZE_PROMPT, SUMMARY_PROMPT_ID } from "@starthunt/llm/prompts";

export async function summarizeTurns(
  turns: ModelMessage[],
  priorSummary?: string,
): Promise<string> {
  const transcript = turns
    .map((t) => `${t.role}: ${typeof t.content === "string" ? t.content : JSON.stringify(t.content)}`)
    .join("\n");

  const prior = priorSummary?.trim();
  const prompt = prior
    ? `${SUMMARIZE_PROMPT}\n\n${EXTEND_PROMPT}\n${prior}\n\nNEW MESSAGES:\n${transcript}`
    : `${SUMMARIZE_PROMPT}\n\nCONVERSATION:\n${transcript}`;

  const chain = chatModelChain();
  // Same dead-key skip as runChatTurn, and needed for the same reason: one key
  // now appears once per model in the chain, so a rejected key would otherwise
  // cost this a wasted round trip per model — inside the same 45s turn budget
  // the agent call is already competing for.
  const deadKeys = new Set<string>();
  const callId = crypto.randomUUID();
  let lastErr: unknown;
  for (const [position, { model, keyId }] of chain.entries()) {
    if (deadKeys.has(keyId)) continue;
    try {
      // No SDK retries: a busy model is skipped for the next one, not waited on.
      const { text } = await withTask(
        "summary",
        () => runAttempt({ callId, position, round: 0 }, () => generateText({ model, prompt, maxRetries: 0 })),
        SUMMARY_PROMPT_ID,
      );
      const summary = text.trim();
      // An empty completion would otherwise be stored as the new summary and
      // silently wipe everything the thread had established. Treat it as a
      // failed hop and let the next model try.
      if (summary) return summary;
      lastErr = new Error("Summarizer returned no text.");
    } catch (err) {
      lastErr = err;
      if (isKeyRejected(err)) deadKeys.add(keyId);
    }
  }
  throw lastErr;
}
