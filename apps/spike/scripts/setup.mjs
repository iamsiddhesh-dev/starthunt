// Puts the spike Worker on Cloudflare: a Hyperdrive config for the database, the
// secrets it needs from apps/web/.env, then the deploy.
//
// Run it yourself after `pnpm --filter spike exec wrangler login`:
//   pnpm --filter spike run setup
//   pnpm --filter spike run setup -- --local   (only writes .dev.vars, for wrangler dev)
//   pnpm --filter spike run setup -- --delete  (removes the Worker and Hyperdrive)
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const NAME = "starthunt-spike";
const SECRETS = [
  "GROQ_API_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "LANGFUSE_SECRET_KEY",
  "LANGFUSE_PUBLIC_KEY",
  "LANGFUSE_BASE_URL",
];

const env = parseEnv(readFileSync(join(root, "../web/.env"), "utf8"));
const state = existsSync(join(root, ".spike.json")) ? JSON.parse(readFileSync(join(root, ".spike.json"), "utf8")) : {};
state.token ??= randomBytes(24).toString("hex");
const save = () => writeFileSync(join(root, ".spike.json"), JSON.stringify(state, null, 2));
const secrets = Object.fromEntries(SECRETS.filter((k) => env[k]).map((k) => [k, env[k]]));
secrets.SPIKE_TOKEN = state.token;

if (process.argv.includes("--local")) {
  writeFileSync(join(root, ".dev.vars"), Object.entries(secrets).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join("\n"));
  const local = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  // wrangler dev connects straight to the database; the id is not used.
  local.hyperdrive = [{ binding: "HYPERDRIVE", id: "0".repeat(32), localConnectionString: env.DATABASE_URL_SESSION }];
  writeFileSync(join(root, "wrangler.local.jsonc"), JSON.stringify(local, null, 2));
  save();
  console.log("Wrote .dev.vars and wrangler.local.jsonc.");
  process.exit(0);
}

const wrangler = createRequire(import.meta.url).resolve("wrangler/bin/wrangler.js", { paths: [root] });
// apps/web/.env holds a Workers AI token, which wrangler must not sign in with.
const shell = { ...process.env, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID, WRANGLER_HIDE_BANNER: "true" };
delete shell.CLOUDFLARE_API_TOKEN;
const run = (args) => execFileSync(process.execPath, [wrangler, ...args], { cwd: root, env: shell, encoding: "utf8" });

if (process.argv.includes("--delete")) {
  console.log(run(["delete", "--name", NAME, "--force"]));
  if (state.hyperdriveId) console.log(run(["hyperdrive", "delete", state.hyperdriveId]));
  delete state.hyperdriveId;
  delete state.url;
  save();
  process.exit(0);
}

if (!state.hyperdriveId) {
  if (!env.DATABASE_URL_SESSION) throw new Error("DATABASE_URL_SESSION is not in apps/web/.env.");
  let out;
  try {
    out = run([
      "hyperdrive", "create", NAME,
      `--connection-string=${env.DATABASE_URL_SESSION}`,
      "--caching-disabled", "true",
      "--origin-connection-limit", "5",
    ]);
  } catch (err) {
    // The error repeats the command line, which holds the database password.
    throw new Error(`hyperdrive create failed: ${String(err.stderr ?? "").replaceAll(env.DATABASE_URL_SESSION, "<db url>")}`);
  }
  state.hyperdriveId = out.match(/[0-9a-f]{32}/)?.[0];
  if (!state.hyperdriveId) throw new Error(`No Hyperdrive id in: ${out}`);
  save();
  console.log("Created the Hyperdrive config.");
}

const config = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
config.hyperdrive = [{ binding: "HYPERDRIVE", id: state.hyperdriveId }];
writeFileSync(join(root, "wrangler.local.jsonc"), JSON.stringify(config, null, 2));

const secretsFile = join(root, ".secrets.tmp.json");
writeFileSync(secretsFile, JSON.stringify(secrets));
try {
  const deployed = spawnSync(process.execPath, [wrangler, "deploy", "-c", "wrangler.local.jsonc", "--secrets-file", secretsFile], {
    cwd: root,
    env: shell,
    encoding: "utf8",
  });
  console.log(deployed.stdout, deployed.stderr);
  if (deployed.status !== 0) process.exit(1);
  state.url = deployed.stdout.match(/https:\/\/\S+\.workers\.dev/)?.[0] ?? state.url;
  state.deploy = deployed.stdout.split("\n").filter((l) => /Total Upload|Startup Time/.test(l)).map((l) => l.trim());
  save();
} finally {
  rmSync(secretsFile, { force: true });
}
