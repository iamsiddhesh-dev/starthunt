// No error reporting here, so Sentry's CPU cost is not in the measurement.
// Errors are kept so a sample that failed is not counted as a cheap one.
import { requests } from "../context";

export function captureException(err: unknown): void {
  requests.getStore()?.errors.push(err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200));
}
export const flush = async () => true;
export const init = () => {};
export const withScope = (fn: (s: unknown) => unknown) => fn({ setTag() {}, setExtra() {} });
