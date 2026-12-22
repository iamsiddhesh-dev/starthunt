import { scope } from "../context";

/** Runs once the response has been sent, as in Next. */
export function after(task: () => unknown): void {
  scope().after.push(task);
}
