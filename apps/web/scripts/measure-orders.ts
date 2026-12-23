// How many job posts withoutAiOrders changes, and every sentence it removes, so
// that a person can read them. Read-only; it reads every active description once.
//
//   pnpm --filter web measure:orders

import { aiOrders, stripHtml } from "@starthunt/core";
import postgres from "postgres";
import { loadPools } from "../eval/golden";

const PAGE = 1000;
const url = process.env.DATABASE_URL_SESSION ?? process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL_SESSION or DATABASE_URL.");
const sql = postgres(url, { prepare: false, max: 1 });

const removed = new Map<string, number>(); // sentence -> posts it was in

/** Whether the filter changes this post, noting what goes. */
function changed(description: string): boolean {
  const orders = aiOrders(description);
  for (const order of orders) {
    const sentence = stripHtml(order);
    removed.set(sentence, (removed.get(sentence) ?? 0) + 1);
  }
  return orders.length > 0;
}

async function main() {
  const golden = loadPools().flatMap((p) => p.jobs);
  const goldenChanged = golden.filter((j) => j.description && changed(j.description));
  console.log(`golden pools: ${goldenChanged.length} of ${golden.length} posts changed`);
  for (const j of goldenChanged) console.log(`  golden: ${j.title} @ ${j.companyName}`);

  let total = 0;
  let posts = 0;
  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const rows = await sql<{ id: string; description: string }[]>`
      select id, description from jobs
       where is_active and description is not null and id > ${after}
       order by id limit ${PAGE}`;
    if (!rows.length) break;
    after = rows[rows.length - 1].id;
    total += rows.length;
    posts += rows.filter((r) => changed(r.description)).length;
  }

  console.log(`active posts: ${posts} of ${total} changed`);
  console.log(`${removed.size} different sentences removed:`);
  for (const [sentence, n] of [...removed].sort((a, b) => b[1] - a[1])) console.log(`  [${n}] ${sentence.slice(0, 300)}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
