// A plain description of the `public` schema, as Postgres itself reports it:
// tables and their RLS flag, columns, constraints and indexes. Two databases
// with the same fingerprint have the same schema, whatever SQL built them.
//
// Used to prove the migrations rebuild production exactly: fingerprint the live
// database, fingerprint a fresh PGlite after running every migration, and diff.
// See scripts/db-fingerprint.ts and tests/migrations.test.ts.

type Query = (sql: string) => Promise<Record<string, unknown>[]>;

export type Fingerprint = {
  tables: string[];
  columns: string[];
  constraints: string[];
  indexes: string[];
};

const TABLES = `
  select c.relname || ' rls=' || c.relrowsecurity as line
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'`;

const COLUMNS = `
  select c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
         || case when a.attnotnull then ' not null' else '' end
         || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') as line
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped`;

const CONSTRAINTS = `
  select c.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid) as line
    from pg_constraint k
    join pg_class c on c.oid = k.conrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     -- Postgres 18 (which PGlite runs) also lists NOT NULL here; 17 (Supabase)
     -- does not. Nullability is already on the column lines above.
     and k.contype <> 'n'`;

const INDEXES = `select indexdef as line from pg_indexes where schemaname = 'public'`;

export async function fingerprint(query: Query): Promise<Fingerprint> {
  const lines = async (sql: string) => (await query(sql)).map((r) => String(r.line)).sort();
  return {
    tables: await lines(TABLES),
    columns: await lines(COLUMNS),
    constraints: await lines(CONSTRAINTS),
    indexes: await lines(INDEXES),
  };
}

/** Lines in one fingerprint and not the other, labelled `-` (a only) and `+` (b only). */
export function diffFingerprints(a: Fingerprint, b: Fingerprint): string[] {
  const out: string[] = [];
  for (const key of Object.keys(a) as (keyof Fingerprint)[]) {
    const left = new Set(a[key]);
    const right = new Set(b[key]);
    for (const l of a[key]) if (!right.has(l)) out.push(`- ${key}: ${l}`);
    for (const r of b[key]) if (!left.has(r)) out.push(`+ ${key}: ${r}`);
  }
  return out;
}
