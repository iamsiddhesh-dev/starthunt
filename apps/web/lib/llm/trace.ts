// One Langfuse record per request (packages/llm/src/langfuse.ts).

import { startRequestTrace, type RequestTrace, type TraceKind } from "@starthunt/llm/langfuse";
import { after } from "next/server";

export function traceRequest(kind: TraceKind): RequestTrace {
  const trace = startRequestTrace(kind);
  try {
    // Sent once the response is finished, so tracing never delays a reply.
    after(() => trace.flush());
  } catch {
    // Not inside a request (a test): nothing will be sent.
  }
  return trace;
}
