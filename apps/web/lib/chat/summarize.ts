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

import { fence, withoutApplicationClaims } from "@starthunt/core";
import { generateText, type ModelMessage } from "ai";
import { attemptLimit, chatModelChain, EmptyReply, tryInOrder, type CallerKeys } from "@/lib/llm";
import { withTask } from "@/lib/llm/usage";
import { EXTEND_PROMPT, SUMMARIZE_PROMPT, SUMMARY_PROMPT_ID } from "@starthunt/llm/prompts";

/** The exact prompt sent, for the injection suite as much as for this file. */
export function buildSummaryPrompt(turns: ModelMessage[], priorSummary?: string): string {
  // Fenced as one block: a message may quote a job post that gives orders.
  const transcript = fence(
    "chat",
    turns
      .map((t) => `${t.role}: ${typeof t.content === "string" ? t.content : JSON.stringify(t.content)}`)
      .join("\n"),
  );

  const prior = priorSummary?.trim();
  return prior
    ? `${SUMMARIZE_PROMPT}\n\n${EXTEND_PROMPT}\n${prior}\n\nNEW MESSAGES:\n${transcript}`
    : `${SUMMARIZE_PROMPT}\n\nCONVERSATION:\n${transcript}`;
}

export async function summarizeTurns(
  turns: ModelMessage[],
  priorSummary?: string,
  { caller, signal }: { caller?: CallerKeys; signal?: AbortSignal } = {},
): Promise<string> {
  const prompt = buildSummaryPrompt(turns, priorSummary);
  const chain = chatModelChain(caller);
  return withTask(
    "summary",
    () =>
      tryInOrder(
        chain,
        async ({ model }, abortSignal) => {
          // No SDK retries: a busy model is skipped for the next one.
          const { text } = await generateText({ model, prompt, abortSignal, maxRetries: 0 });
          const summary = withoutApplicationClaims(text).trim();
          // An empty completion stored as the new summary would silently wipe
          // everything the thread had established. The next model gets a go.
          if (!summary) throw new EmptyReply("Summarizer returned no text.");
          return summary;
        },
        signal,
        // Never waits for a busy model: the reply still has to fit in the turn,
        // and a turn without a summary only loses some older context.
        0,
        { attemptMs: (i) => attemptLimit("chat", chain[i].provider) },
      ),
    SUMMARY_PROMPT_ID,
  );
}
