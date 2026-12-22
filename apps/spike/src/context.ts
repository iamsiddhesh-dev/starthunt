// What one request carries. The app's handlers reach for cookies, the database
// and after() as globals; here they come from the request they belong to.
import { AsyncLocalStorage } from "node:async_hooks";

export interface Env {
  HYPERDRIVE: { connectionString: string };
  SPIKE_TOKEN: string;
  NEXT_PUBLIC_SUPABASE_URL: string;
}

export interface Ctx {
  waitUntil(promise: Promise<unknown>): void;
}

export interface RequestScope {
  env: Env;
  ctx: Ctx;
  cookies: Map<string, string>;
  setCookies: string[];
  after: Array<() => unknown>;
  fetches: Record<string, number>;
  queries: number;
  errors: string[];
  stub: boolean;
  langfuse: boolean;
  closeDb?: () => Promise<void>;
}

export const requests = new AsyncLocalStorage<RequestScope>();

export function scope(): RequestScope {
  const s = requests.getStore();
  if (!s) throw new Error("Used outside a request.");
  return s;
}
