// Counts resume files in storage that no profile points to. Reads only: it
// deletes nothing, and prints no names or ids.
//
//   pnpm --filter web count:lost-files

import { createClient } from "@supabase/supabase-js";
import { isNotNull } from "drizzle-orm";
import { profiles, users } from "@/db/schema";
import { db } from "@/lib/db";
import { listUserFiles } from "@/lib/storage";

const PAGE = 100;

async function folders(): Promise<string[]> {
  const bucket = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!).storage.from("resumes");
  const found: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await bucket.list("", { limit: PAGE, offset });
    if (error) throw error;
    // A folder has no id of its own.
    found.push(...data.filter((entry) => !entry.id).map((entry) => entry.name));
    if (data.length < PAGE) return found;
  }
}

async function main() {
  const rows = await db.select({ path: profiles.resumePath }).from(profiles).where(isNotNull(profiles.resumePath));
  const inUse = new Set(rows.map((row) => row.path));
  const people = new Set((await db.select({ id: users.id }).from(users)).map((row) => row.id));

  let files = 0;
  let lost = 0;
  let ownerGone = 0;
  const stored = new Set<string>();
  const all = await folders();
  for (const folder of all) {
    for (const path of await listUserFiles(folder)) {
      files++;
      stored.add(path);
      if (inUse.has(path)) continue;
      lost++;
      if (!people.has(folder)) ownerGone++;
    }
  }
  console.log(`${files} files in ${all.length} folders; ${inUse.size} profiles point to a file.`);
  console.log(`${lost} files no profile points to, ${ownerGone} of them from people who no longer exist here.`);
  console.log(`${[...inUse].filter((path) => !stored.has(path!)).length} profiles point to a file that is not there.`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
