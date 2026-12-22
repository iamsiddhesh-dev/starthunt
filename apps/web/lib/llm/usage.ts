// The package's usage recording, plus the one thing only this app does with it:
// a local file of every call, for scripts/measure-tokens.ts --live.

import { appendFileSync } from "node:fs";
import { addGlobalSink, type LlmCallUsage } from "@starthunt/llm/usage";

export * from "@starthunt/llm/usage";

// Never in production: a file write per call on a serverless function is
// pointless, and the path would be whatever the env said.
function writeUsageFile(u: LlmCallUsage): void {
  const file = process.env.LLM_USAGE_LOG;
  if (!file || process.env.NODE_ENV === "production") return;
  try {
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...u })}\n`);
  } catch (err) {
    console.error("[llm] could not write usage log:", err);
  }
}

addGlobalSink(writeUsageFile);
