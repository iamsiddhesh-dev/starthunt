// Starts `next dev` with LLM_USAGE_LOG set, so every model call the server
// makes is appended to .next/llm-usage.jsonl for scripts/measure-tokens.ts
// --live. A launcher rather than an inline env var because the syntax for one
// differs between shells. Development only: lib/llm/usage.ts ignores the
// variable in production.
import { spawn } from "node:child_process";
import { join } from "node:path";

const env = { ...process.env, LLM_USAGE_LOG: join(process.cwd(), ".next", "llm-usage.jsonl") };
const child = spawn(process.execPath, [join("node_modules", "next", "dist", "bin", "next"), "dev"], {
  env,
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
