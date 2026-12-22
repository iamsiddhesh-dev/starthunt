// `next start` with the visitor limits raised, so measure:chat can take ten
// turns and two searches as one new visitor. Run `next build` first.
import { spawn } from "node:child_process";
import { join } from "node:path";

const env = {
  ...process.env,
  QUOTA_ANON_CHAT_TURNS: "100",
  QUOTA_ANON_SEARCHES: "10",
  QUOTA_ANON_TOKENS: "1000000",
};
const child = spawn(process.execPath, [join("node_modules", "next", "dist", "bin", "next"), "start"], {
  env,
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
