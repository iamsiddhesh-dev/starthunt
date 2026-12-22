// Structured generation, routed by task. No cache here: the app adds that, since
// it lives in the database.

import { generateObject } from "ai";
import type { ZodTypeAny, z } from "zod";
import { CHAT_WAIT_MS, OFFLINE_WAIT_MS, tryInOrder } from "./chain";
import { clientFor, isOwnKey, keyName, keysFor, nextStart, type CallerKeys } from "./providers";
import { attemptLimit, TASK_OPTIONS, TASK_ROUTES, type LlmTask } from "./routes";
import { withTask } from "./usage";

export interface StructuredParams<S extends ZodTypeAny> {
  task: LlmTask;
  prompt: string;
  /** Which version of which prompt `prompt` is, for traces. */
  promptId?: string;
  schema: S;
  // The caller's own provider keys, when they have brought some. Optional
  // everywhere, so the offline scripts and the harvester keep working with no
  // user in scope at all.
  caller?: CallerKeys;
  // Give up when this fires, including any wait for a busy model.
  signal?: AbortSignal;
  // Use only this model of the task's chain. For the ranking eval, where a busy
  // minute must not change which model's scores are measured.
  onlyModel?: string;
}

// The chain is the task's models, best fit first, and within each model every
// key for its provider. A rate limit is per key, so another key for the same
// model is better than a weaker model. tryInOrder walks it.
export async function generateStructured<S extends ZodTypeAny>(params: StructuredParams<S>): Promise<z.infer<S>> {
  const chain = TASK_ROUTES[params.task]
    .filter((step) => !params.onlyModel || step.model === params.onlyModel)
    .map((step) => ({ step, keys: keysFor(step.provider, params.caller) }))
    .filter(({ keys }) => keys.length > 0);

  if (chain.length === 0) {
    throw new Error(
      `No API key configured for any provider in the "${params.task}" chain. Set GROQ_API_KEYS (comma-separated), or CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.`,
    );
  }

  const entries = chain.flatMap(({ step, keys }) => {
    const start = nextStart(step.provider, keys.length);
    return keys.map((_, n) => {
      const apiKey = keys[(start + n) % keys.length];
      return { step, apiKey, keyId: keyName(step.provider, apiKey), modelId: step.model };
    });
  });

  const object = await withTask(
    params.task,
    () =>
      tryInOrder(
        entries,
        async ({ step, apiKey }, signal) => {
          const result = await generateObject({
            model: clientFor(step.provider, apiKey, isOwnKey(step.provider, apiKey, params.caller))(step.model),
            schema: params.schema,
            prompt: params.prompt,
            providerOptions: TASK_OPTIONS[params.task],
            abortSignal: signal,
            maxRetries: 0,
          });
          return result.object;
        },
        params.signal,
        params.task === "rerank" ? CHAT_WAIT_MS : OFFLINE_WAIT_MS,
        { attemptMs: (i) => attemptLimit(params.task, entries[i].step.provider) },
      ),
    params.promptId,
  );
  return object as z.infer<S>;
}
