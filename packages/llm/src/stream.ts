// The two halves of streaming one model reply: wait for it to start, then watch
// it until it ends.

import { AttemptTimeout, StreamFailure } from "./errors";

/** As much of a stream part as this file reads. */
interface Part {
  type: string;
  delta?: unknown;
  error?: unknown;
}

interface Streamed<P extends Part> {
  stream: ReadableStream<P>;
}

// What a user can see or what commits the model: before one of these, another
// model can still take over without anyone noticing.
const starts = (part: Part): boolean =>
  (part.type === "text-delta" && !!part.delta) ||
  part.type === "tool-input-start" ||
  part.type === "tool-call" ||
  part.type === "finish";

/**
 * Read a reply up to its first word or tool call, and return it with those parts
 * still in front. Throws when it fails before then, so a chain can move on.
 */
export async function openStream<P extends Part, R extends Streamed<P>>(pending: PromiseLike<R>): Promise<R> {
  const result = await pending;
  const reader = result.stream.getReader();
  const held: P[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new StreamFailure("it ended with nothing in it");
      if (value.type === "error") throw new StreamFailure(value.error);
      held.push(value);
      if (starts(value)) break;
    }
  } catch (err) {
    void reader.cancel(err).catch(() => {});
    if (err instanceof StreamFailure || (err as Error)?.name === "AbortError") throw err;
    throw new StreamFailure(err);
  }

  return {
    ...result,
    stream: new ReadableStream<P>({
      async pull(controller) {
        const first = held.shift();
        if (first) return controller.enqueue(first);
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    }),
  };
}

/**
 * Watch a reply that has started. A break or a long silence becomes an error
 * part followed by a finish, which leaves the words already sent in place.
 * `onEnd` is told once how it went: nothing, an error, or "cancelled" when the
 * caller's side gave up.
 */
export function guardStream<P extends Part>(
  stream: ReadableStream<P>,
  opts: { idleMs: number; signal?: AbortSignal; onEnd: (err?: unknown) => void },
): ReadableStream<P> {
  const reader = stream.getReader();
  let finished = false;
  let failure: unknown;
  let reported = false;
  const end = (err?: unknown) => {
    if (!reported) opts.onEnd(err);
    reported = true;
  };

  const read = () =>
    new Promise<Awaited<ReturnType<typeof reader.read>>>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new AttemptTimeout(`the reply stopped for ${opts.idleMs} ms`)),
        opts.idleMs,
      );
      reader.read().then(resolve, reject).finally(() => clearTimeout(timer));
    });

  return new ReadableStream<P>({
    async pull(controller) {
      try {
        const { done, value } = await read();
        if (done) {
          end(failure);
          return controller.close();
        }
        if (value.type === "error") failure = new StreamFailure(value.error);
        if (value.type === "finish") finished = true;
        controller.enqueue(value);
      } catch (err) {
        void reader.cancel(err).catch(() => {});
        // Their deadline, not the model's fault.
        if (opts.signal?.aborted) {
          end("cancelled");
          return controller.error(err);
        }
        const broke = err instanceof AttemptTimeout ? err : new StreamFailure(err);
        end(broke);
        controller.enqueue({ type: "error", error: broke } as unknown as P);
        if (!finished) {
          controller.enqueue({
            type: "finish",
            finishReason: { unified: "error", raw: undefined },
            usage: {
              inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: undefined, text: undefined, reasoning: undefined },
            },
          } as unknown as P);
        }
        controller.close();
      }
    },
    cancel: (reason) => {
      end("cancelled");
      return reader.cancel(reason);
    },
  });
}
