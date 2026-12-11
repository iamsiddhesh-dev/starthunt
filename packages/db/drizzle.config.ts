import { defineConfig } from "drizzle-kit";
import fs from "node:fs";

// Reads .env when there is one. CI has none: `db:check` only compares
// schema.ts with the migration files and never connects.
// The one .env file is the web app's.
function loadEnv() {
  const file = "../../apps/web/.env";
  if (!fs.existsSync(file)) return;
  const content = fs.readFileSync(file, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}
loadEnv();

export default defineConfig({
  schema: "./src/schema.ts",
  out: "./migrations",
  dialect: "postgresql",
  // Supabase keeps auth, storage and others beside ours. Only `public` is the app's.
  schemaFilter: ["public"],
  // The applied-migrations table lives outside `public`, so the PostgREST API
  // that the browser's anon key can reach never sees it.
  migrations: { schema: "drizzle", table: "__drizzle_migrations" },
  dbCredentials: {
    // DDL goes over the SESSION pooler (port 5432). The app's DATABASE_URL is
    // the transaction pooler (6543), where SET does not last and some DDL fails.
    url: process.env.DATABASE_URL_SESSION ?? process.env.DATABASE_URL ?? "",
  },
});
