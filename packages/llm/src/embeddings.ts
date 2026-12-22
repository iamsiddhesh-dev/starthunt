// --- Embeddings (Cohere) -----------------------------------------------------
// Direct REST call (thin fetch client, no extra dependency). Cohere's free trial
// key needs no payment method and allows 2,000 inputs/min — orders of magnitude
// above Voyage's no-card 3 RPM, which was too fragile to warm the corpus while
// anything else touched the key. embed-v4.0 at output_dimension 1024 matches our
// vector(1024) columns. Profile and job embeddings MUST use the same model +
// dimension to be comparable; both go through here.
// Trial cap: 1,000 API calls/month — the full ~15k corpus is ~162 calls (96
// texts each), so plenty of headroom for incremental re-runs + profile builds.

const COHERE_URL = "https://api.cohere.com/v2/embed";
// `||` not `??`: an empty-string env var (COHERE_MODEL= in .env) must still fall
// back to the default, not send a blank model.
const COHERE_MODEL = process.env.COHERE_MODEL || "embed-v4.0";
const COHERE_DIM = 1024;
/** Stored in jobs.embedding_model next to every vector embedTexts makes. */
export const EMBEDDING_MODEL_ID = `cohere/${COHERE_MODEL}`;
const COHERE_BATCH = 96; // Cohere's hard max texts per request

type InputType = "query" | "document";

/** The defaults suit the backfill, which can wait. A call a person is waiting on
 *  passes both: the retries alone outlast the chat route's 60 s. */
export interface EmbedOptions {
  maxRetries?: number;
  timeoutMs?: number;
}

interface CohereResponse {
  embeddings: { float: number[][] };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cohereEmbedBatch(
  texts: string[],
  inputType: InputType,
  { maxRetries = 6, timeoutMs }: EmbedOptions,
): Promise<number[][]> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(COHERE_URL, {
      method: "POST",
      signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.COHERE_API_KEY}`,
      },
      body: JSON.stringify({
        model: COHERE_MODEL,
        texts,
        input_type: inputType === "query" ? "search_query" : "search_document",
        output_dimension: COHERE_DIM,
        embedding_types: ["float"],
      }),
    });

    if (res.ok) {
      const json = (await res.json()) as CohereResponse;
      return json.embeddings.float;
    }

    // 429 (rate limit) / 5xx are transient — honor Retry-After, else backoff.
    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const ra = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(2000 * 2 ** attempt, 30000);
      await sleep(wait);
      continue;
    }

    const body = await res.text().catch(() => "");
    throw new Error(`Cohere embeddings ${res.status}: ${body.slice(0, 300)}`);
  }
}

// Embed a batch of texts. `inputType` maps to Cohere's asymmetric-retrieval
// types: the job corpus is "document" (search_document), the profile (which we
// match against the corpus) is "query" (search_query).
export async function embedTexts(
  texts: string[],
  inputType: InputType = "document",
  options: EmbedOptions = {},
): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += COHERE_BATCH) {
    const vecs = await cohereEmbedBatch(texts.slice(i, i + COHERE_BATCH), inputType, options);
    out.push(...vecs);
  }
  return out;
}
