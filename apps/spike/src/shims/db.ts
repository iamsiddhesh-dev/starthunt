// A database client per request: a Worker cannot use a socket another request
// opened. Queries are counted as they are sent.
import { createDb, type Db } from "@starthunt/db";
import { scope, type RequestScope } from "../context";

const clients = new WeakMap<RequestScope, Db>();

function client(): Db {
  const s = scope();
  let db = clients.get(s);
  if (!db) {
    const options = { max: 5, debug: () => void s.queries++ };
    db = createDb(s.env.HYPERDRIVE.connectionString, options);
    const made = db;
    s.closeDb = () => (made as unknown as { $client: { end(o: { timeout: number }): Promise<void> } }).$client.end({ timeout: 5 });
    clients.set(s, db);
  }
  return db;
}

export const db = new Proxy({} as Db, {
  get(_, property) {
    const target = client();
    const value = Reflect.get(target, property) as unknown;
    return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
  },
});
