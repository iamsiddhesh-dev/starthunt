// Sends one record per request to Langfuse: what was tried, how long each try
// took, what it cost in tokens, and whether it fell back.
//
// NUMBERS AND LABELS ONLY. An AttemptEvent holds no prompt, reply, resume, name
// or user id, and nothing else is sent. That is the same rule Sentry follows
// here (apps/web/lib/sentry.ts), and it is why the records are made by hand:
// Langfuse's AI SDK plugin sends the prompt and the reply by default.
//
// Our own tracer provider, so Sentry's is untouched. Two settings matter because
// of that, both found the hard way:
//   - AlwaysOnSampler: Sentry keeps 1 request in 20, and the default sampler
//     would copy its "drop this one" onto our spans.
//   - ROOT_CONTEXT: without it our spans become children of Sentry's, pointing
//     at a parent Langfuse never receives.

import { setLangfuseTracerProvider, startObservation } from "@langfuse/tracing";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { context, ROOT_CONTEXT } from "@opentelemetry/api";
import { AlwaysOnSampler, BasicTracerProvider, type SpanExporter } from "@opentelemetry/sdk-trace-base";
import { withAttemptSink, type AttemptEvent } from "./usage";

export type TraceKind = "chat turn" | "resume upload" | "outreach draft";

export interface RequestTrace {
  /** Run `fn`, collecting every model attempt made inside it. */
  run<T>(fn: () => T): T;
  /** The user has their answer. The first call wins. */
  end(outcome: "ok" | "error"): void;
  /** Build the record and send it. Never throws. */
  flush(): Promise<void>;
}

let processor: LangfuseSpanProcessor | null | undefined;
let testExporter: SpanExporter | undefined;

/** Send to this instead of Langfuse. For tests. */
export function setTraceExporter(exporter: SpanExporter | undefined): void {
  testExporter = exporter;
  processor = undefined;
}

function getProcessor(): LangfuseSpanProcessor | null {
  if (processor !== undefined) return processor;
  if (!testExporter && !(process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY)) {
    return (processor = null);
  }
  processor = new LangfuseSpanProcessor({
    exporter: testExporter,
    environment: process.env.VERCEL_ENV ?? "local",
    mediaUploadEnabled: false,
    timeout: 3,
  });
  setLangfuseTracerProvider(
    new BasicTracerProvider({ sampler: new AlwaysOnSampler(), spanProcessors: [processor] }),
  );
  return processor;
}

/** A call failed over when its first try did not answer. */
function summarize(attempts: AttemptEvent[]) {
  const calls = new Set(attempts.map((a) => a.callId));
  const failedOver = new Set(attempts.filter((a) => a.outcome !== "ok").map((a) => a.callId));
  return {
    calls: calls.size,
    attempts: attempts.length,
    failedAttempts: attempts.filter((a) => a.outcome !== "ok").length,
    failedOver: failedOver.size,
    // Answered, but not by the first model in the chain. The breaker saves the
    // wasted tries, not this.
    backup: attempts.filter((a) => a.outcome === "ok" && a.position > 0).length,
  };
}

function record(kind: TraceKind, startedAt: number, endedAt: number, outcome: string, attempts: AttemptEvent[]): void {
  context.with(ROOT_CONTEXT, () => {
    const root = startObservation(
      kind,
      { metadata: { outcome, durationMs: endedAt - startedAt, ...summarize(attempts) } },
      { startTime: new Date(startedAt) },
    );
    const parentSpanContext = root.otelSpan.spanContext();
    for (const a of attempts) {
      startObservation(
        a.task,
        {
          model: a.model,
          level: a.outcome === "ok" ? "DEFAULT" : "WARNING",
          statusMessage: a.outcome,
          ...(a.input === undefined
            ? {}
            : {
                usageDetails: {
                  input: a.input - (a.cached ?? 0),
                  input_cached: a.cached ?? 0,
                  output: a.output ?? 0,
                },
              }),
          metadata: {
            provider: a.provider,
            firstMs: a.firstMs,
            outcome: a.outcome,
            status: a.status,
            position: a.position,
            round: a.round,
            callId: a.callId,
            promptId: a.promptId,
            ownKey: a.ownKey,
            reasoning: a.reasoning,
          },
        },
        { asType: "generation", startTime: new Date(a.startedAt), parentSpanContext },
      ).end(new Date(a.startedAt + a.durationMs));
    }
    root.end(new Date(endedAt));
  });
}

export function startRequestTrace(kind: TraceKind, startedAt: number = Date.now()): RequestTrace {
  const attempts: AttemptEvent[] = [];
  let ended: { at: number; outcome: string } | undefined;
  let sent = false;

  return {
    run: (fn) => withAttemptSink((a) => attempts.push(a), fn),
    end(outcome) {
      ended ??= { at: Date.now(), outcome };
    },
    async flush() {
      if (sent) return;
      sent = true;
      try {
        // Nothing was asked of a model: nothing to learn, and units are limited.
        const to = attempts.length ? getProcessor() : null;
        if (!to) return;
        const end = ended ?? { at: Date.now(), outcome: "error" };
        record(kind, startedAt, end.at, end.outcome, attempts);
        await to.forceFlush();
      } catch (err) {
        console.error("[llm] could not send the trace:", err);
      }
    },
  };
}
