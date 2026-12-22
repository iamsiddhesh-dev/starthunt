// The app's tracing, with a switch so its cost can be measured.
import { traceRequest as traceWithLangfuse } from "../../../web/lib/llm/trace";
import { scope } from "../context";

export function traceRequest(kind: Parameters<typeof traceWithLangfuse>[0]): ReturnType<typeof traceWithLangfuse> {
  if (scope().langfuse) return traceWithLangfuse(kind);
  return { run: (fn) => fn(), end: () => {}, flush: async () => {} };
}
