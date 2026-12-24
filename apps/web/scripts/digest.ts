// Sends the daily email over Gmail SMTP. Run by harvest.yml after the new jobs
// are embedded (docs/runbooks/digest.md).
//
//   pnpm --filter web digest -- --dry-run          # writes the emails to a folder
//   pnpm --filter web digest -- --only <address>   # sends to one opted-in account

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nodemailer from "nodemailer";
import { runDigest, type Outgoing } from "@/lib/digest/run";
import { digestSecret } from "@/lib/digest/token";
import { withUsageSink } from "@/lib/llm/usage";
import { SITE_URL } from "@/lib/site";

const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const dryRun = process.argv.includes("--dry-run");
const siteUrl = process.env.SITE_URL?.trim() || SITE_URL;

async function ping(ok: boolean) {
  const url = process.env.DIGEST_HEARTBEAT_URL;
  if (!url || dryRun) return;
  const target = ok ? url : `${url.replace(/\/$/, "")}/fail`;
  await fetch(target, { signal: AbortSignal.timeout(10_000) }).catch((err) => console.error("heartbeat failed:", err.message));
}

function sender(): (mail: Outgoing) => Promise<void> {
  if (dryRun) {
    const dir = mkdtempSync(join(tmpdir(), "digest-"));
    console.log(`dry run: emails go to ${dir}`);
    let n = 0;
    return async (mail) => {
      n++;
      writeFileSync(join(dir, `${n}.html`), mail.html);
      writeFileSync(join(dir, `${n}.txt`), `To: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    };
  }

  const user = process.env.GMAIL_USER!;
  const transport = nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass: process.env.GMAIL_APP_PASSWORD! },
  });
  return async (mail) => {
    await transport.sendMail({
      from: { name: "startHunt", address: user },
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      headers: {
        "List-Unsubscribe": `<${mail.unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
  };
}

async function main() {
  const secret = digestSecret();
  const configured = secret && (dryRun || (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD));
  if (!configured) {
    console.log("digest not configured (DIGEST_SECRET, GMAIL_USER, GMAIL_APP_PASSWORD): nothing sent.");
    return;
  }

  const started = Date.now();
  let tokens = 0;
  const result = await withUsageSink(
    (u) => {
      tokens += u.input + u.output;
    },
    () =>
      runDigest({
        send: sender(),
        siteUrl,
        secret,
        only: flag("--only"),
        record: !dryRun,
        log: (m) => console.error(m),
      }),
  );
  console.log(
    `digest: ${result.sent} sent, ${result.skipped} skipped, ${result.failed} failed, ${tokens} tokens, ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  // Some failing is logged; every one failing is an outage.
  const ok = !(result.failed && !result.sent);
  await ping(ok);
  if (!ok) process.exitCode = 1;
}

main()
  .catch(async (err) => {
    console.error(err);
    await ping(false);
    process.exitCode = 1;
  })
  // The database pool would keep the process alive.
  .finally(() => process.exit(process.exitCode ?? 0));
