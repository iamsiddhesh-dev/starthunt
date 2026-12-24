// The app's door to @starthunt/llm: the same names as the package, plus the
// database cache around structured calls.

import { generateStructured, type StructuredParams } from "@starthunt/llm";
import type { ZodTypeAny, z } from "zod";
import { reportError } from "@/lib/report";
import { readCache, writeCache } from "./cache";
// Registers the local usage file writer before anything can make a call.
import "./usage";

export * from "@starthunt/llm";

// cacheTtlMs, when set, checks/writes a DB cache keyed on (task, sha256 of
// cacheScope + the exact prompt) before/after the chain — see ./cache.ts for why
// this exists instead of more API keys. Omit it for prompts that are expected to
// differ every call (e.g. draft generation's correction-retry loop), where a
// cache would never hit and is pure overhead.
//
// The cache is not keyed on `caller`: whose key paid does not change the answer.
// It IS keyed on cacheScope, which is whose data the question is about.
export async function extractStructured<S extends ZodTypeAny>(
  params: StructuredParams<S> &
    ({ cacheTtlMs: number; cacheScope: string } | { cacheTtlMs?: never; cacheScope?: never }),
): Promise<z.infer<S>> {
  if (params.cacheTtlMs) {
    const cached = await readCache(params.cacheScope, params.task, params.prompt, params.cacheTtlMs);
    // Re-validate through the current zod schema rather than trusting the
    // stored shape blindly — guards against a schema change since the row was
    // written.
    if (cached) {
      const parsed = params.schema.safeParse(cached);
      if (parsed.success) return parsed.data as z.infer<S>;
    }
  }

  const object = await generateStructured(params);
  if (params.cacheTtlMs) {
    // The answer is good and paid for, so a failed save must not lose it.
    await writeCache(params.cacheScope, params.task, params.prompt, object).catch((err) => reportError(err, "llm cache"));
  }
  return object;
}
