// bge-m3 embeddings on Workers AI, through the native /ai/run endpoint.
//
// Measured 2026-12-20: 1024 dimensions; the response header cf-ai-neurons gives
// the cost of the request; a request is refused with 413 when the estimated
// tokens of all its texts pass 60,000 (100 texts of 2,000 characters fit, 200
// did not). The model takes no query/document input type.
//
// The free plan's 10,000 neurons a day are shared with the chat's Workers AI
// fallback, so callers that embed in bulk cap what they spend.

/** Which model made a vector. Vectors of two models are never compared. */
export const BGE_MODEL_ID = "workersai/bge-m3";

const BATCH = 64;
const MAX_RETRIES = 4;

/** The day's free neurons are used up. Nothing to retry before 00:00 UTC. */
export class EmbeddingQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmbeddingQuotaError";
  }
}

export interface Embedded {
  vectors: number[][];
  neurons: number;
}

interface BgeResponse {
  result?: { data?: number[][] };
  errors?: { message?: string; code?: number }[];
}

export interface EmbedOptions {
  sleep?: (ms: number) => Promise<unknown>;
}

async function embedBatch(texts: string[], sleep: (ms: number) => Promise<unknown>): Promise<Embedded> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = (process.env.CLOUDFLARE_API_TOKENS || process.env.CLOUDFLARE_API_TOKEN)?.split(",")[0]?.trim();
  if (!accountId || !token) {
    throw new Error("Embeddings need CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.");
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/baai/bge-m3`;

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      // Without truncate_inputs one over-long text fails the whole batch.
      body: JSON.stringify({ text: texts, truncate_inputs: true }),
    });
    const body = (await res.json().catch(() => ({}))) as BgeResponse;

    if (res.ok) {
      const vectors = body.result?.data;
      if (vectors?.length !== texts.length) {
        throw new Error(`Workers AI returned ${vectors?.length ?? 0} vectors for ${texts.length} texts`);
      }
      return { vectors, neurons: Number(res.headers.get("cf-ai-neurons")) || 0 };
    }

    const message = body.errors?.map((e) => e.message).join("; ") || res.statusText;
    // Too many tokens in one request: text in some languages costs far more per
    // character, so halve the batch and go on.
    if (res.status === 413 && texts.length > 1) {
      const half = Math.ceil(texts.length / 2);
      const a = await embedBatch(texts.slice(0, half), sleep);
      const b = await embedBatch(texts.slice(half), sleep);
      return { vectors: [...a.vectors, ...b.vectors], neurons: a.neurons + b.neurons };
    }
    if (res.status === 429 && /neurons|daily free allocation/i.test(message)) {
      throw new EmbeddingQuotaError(message);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    throw new Error(`Workers AI embeddings ${res.status}: ${message.slice(0, 300)}`);
  }
}

// Job text is cut to a length, which can leave half of an emoji behind. Workers AI
// refuses the whole batch for it ("must be valid JSON"), so swap the half for U+FFFD.
const wellFormed = (s: string) => new TextDecoder().decode(new TextEncoder().encode(s));

export async function embedBge(texts: string[], opts: EmbedOptions = {}): Promise<Embedded> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const out: Embedded = { vectors: [], neurons: 0 };
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = await embedBatch(texts.slice(i, i + BATCH).map(wellFormed), sleep);
    out.vectors.push(...batch.vectors);
    out.neurons += batch.neurons;
  }
  return out;
}
