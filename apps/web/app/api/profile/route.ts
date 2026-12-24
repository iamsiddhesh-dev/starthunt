// Reads one file: a resume, or the PDF of a LinkedIn profile.
//
// Nothing is saved until the file has been read. A file we cannot read must
// leave the profile, and the resume it was made from, exactly as they were.

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { profiles, users } from "@/db/schema";
import { getOrCreateUser } from "@/lib/user";
import { keyringFor } from "@/lib/keys/store";
import { withUsageSink } from "@/lib/llm/usage";
import { chargeTokens, tokenBudget, tokenBudgetMessage, tokenMeter } from "@/lib/usage/tokens";
import { removeFiles, uploadResume } from "@/lib/storage";
import { detectResumeKind, extractResumeText, parseResume, UnreadableFileError } from "@/lib/profile/resume";
import { saveProfile, type ProfileInput } from "@/lib/profile/save";
import { reportError } from "@/lib/report";
import { traceRequest } from "@/lib/llm/trace";

// The most Vercel's free plan allows. Reading stops before it, so there is time
// left to save the result or to say what went wrong.
export const maxDuration = 60;
const READ_BUDGET_MS = 40_000;

// Vercel refuses a request body over about 4.5 MB before this code runs, and not
// with JSON, so the limit here stays under it. The browser checks it first
// (components/chat/words.ts).
const MAX_FILE_BYTES = 4 * 1024 * 1024;

const READER_DOWN =
  "I couldn't read that just now, the problem is on my side and not in your file. Give it a minute and attach it again.";

const refuse = (status: number, error: string) => Response.json({ error }, { status });

const fileIn = (form: FormData, field: string): File | null => {
  const value = form.get(field);
  return value instanceof File && value.size > 0 ? value : null;
};

function unread(err: unknown, context: string): Response {
  if (err instanceof UnreadableFileError) return refuse(422, err.message);
  console.error(`[profile] ${context} failed:`, err);
  reportError(err, context);
  return refuse(503, READER_DOWN);
}

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const resume = form && fileIn(form, "resume");
  const file = resume ?? (form && fileIn(form, "linkedin"));
  if (!file) return refuse(400, "Attach a resume or a LinkedIn PDF.");
  if (file.size > MAX_FILE_BYTES) return refuse(413, "The file is over 4 MB.");

  const userId = await getOrCreateUser();
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (!resume) {
    let linkedinText: string;
    try {
      linkedinText = await extractResumeText(bytes, "pdf");
    } catch (err) {
      return unread(err, "linkedin pdf");
    }
    return saved(await saveProfile(userId, { linkedinText }), false);
  }

  const kind = detectResumeKind(file.type, file.name);
  if (!kind) return refuse(400, `Unsupported resume file type: ${file.type || file.name}. Use PDF, DOCX, or TXT.`);

  // Reading a resume is two model calls on the full text, so it counts against
  // the day's token budget like a chat turn (lib/usage/tokens.ts).
  const [account] = await db
    .select({ isAnonymous: users.isAnonymous })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const isAnonymous = account?.isAnonymous ?? true;
  const callerKeys = await keyringFor(userId);
  const budget = await tokenBudget(userId, { isAnonymous, caller: callerKeys });
  if (!budget.allowed) return refuse(429, tokenBudgetMessage(isAnonymous));

  // Copied first: the PDF reader empties the array it is given.
  const original = Buffer.from(bytes);
  const trace = traceRequest("resume upload");
  const meter = tokenMeter();
  let parsed: Awaited<ReturnType<typeof parseResume>>;
  try {
    const signal = AbortSignal.timeout(READ_BUDGET_MS);
    parsed = await trace.run(() =>
      withUsageSink(meter.sink, () => parseResume(bytes, kind, userId, { caller: callerKeys, signal })),
    );
    trace.end("ok");
  } catch (err) {
    trace.end("error");
    return unread(err, "resume parse");
  } finally {
    // A failed reading used tokens too.
    await chargeTokens(userId, meter.total);
  }

  // Read before saveProfile, which overwrites the only pointer to the old file.
  const [before] = await db
    .select({ resumePath: profiles.resumePath })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);
  const previous = before?.resumePath ?? null;

  const resumePath = await uploadResume(userId, original, kind);
  let result: Awaited<ReturnType<typeof saveProfile>>;
  try {
    result = await saveProfile(userId, {
      resumePath,
      resumeFilename: file.name,
      resumeText: parsed.text,
      resumeFacts: parsed.facts,
    } satisfies ProfileInput);
  } catch (err) {
    await removeFiles([resumePath]);
    throw err;
  }

  // Only once the new path is safely stored.
  if (previous) {
    const removed = await removeFiles([previous]);
    console.log(`[profile] replaced resume for ${userId}; removed ${removed} previous object(s).`);
  }
  return saved(result, !!previous);
}

/**
 * `replacedResume` tells the client this was a replacement rather than a first
 * upload, so the agent can offer a clean start (lib/chat/narration.ts).
 */
function saved({ profileId, playback, canSearch }: Awaited<ReturnType<typeof saveProfile>>, replacedResume: boolean) {
  return Response.json({ profileId, playback, canSearch, replacedResume });
}
