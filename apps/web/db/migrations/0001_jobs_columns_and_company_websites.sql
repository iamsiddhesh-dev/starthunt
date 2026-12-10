ALTER TABLE "jobs" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "embedded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "required_years" integer;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "requires_enrollment" boolean;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "link_status" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "link_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "llm_cache" ADD COLUMN "user_id" uuid;--> statement-breakpoint
-- Himalayas gives pubDate in Unix SECONDS; the harvester passed it to
-- new Date(), which reads MILLISECONDS, so those rows landed in January 1970.
-- Multiplying the stored epoch by 1000 gives back the real date (checked
-- against the raw payload: identical on every row). Fails if any fixed date
-- comes out implausible.
DO $$
DECLARE bad int;
BEGIN
  WITH fixed AS (
    UPDATE "jobs" SET "posted_at" = to_timestamp(extract(epoch from "posted_at") * 1000)
     WHERE "source" = 'himalayas' AND "posted_at" < '1971-01-01'
    RETURNING "posted_at"
  )
  SELECT count(*) INTO bad FROM fixed
   WHERE "posted_at" < '2015-01-01' OR "posted_at" > now() + interval '1 day';
  IF bad > 0 THEN
    RAISE EXCEPTION '% fixed posted_at values fall outside 2015..now', bad;
  END IF;
END $$;--> statement-breakpoint
-- Every stored job vector so far came from Cohere embed-v4.0 (6 sampled across
-- the corpus re-embedded at cosine 0.9999). Safe to run again.
UPDATE "jobs" SET "embedding_model" = 'cohere/embed-v4.0'
 WHERE "embedding" IS NOT NULL AND "embedding_model" IS NULL;--> statement-breakpoint
-- Companies whose websites differ only in spelling (http vs https, www, a
-- trailing slash, tracking parameters) are one company. Keep the row that has
-- an ATS, then the one with the most jobs; move the others' jobs onto it; fill
-- any field it lacks from the next best row; delete the rest. The website rule
-- is normalizeWebsiteSql in @starthunt/core (tests check this file uses it).
CREATE TEMP TABLE "company_merge" ON COMMIT DROP AS
SELECT c."id",
       first_value(c."id") OVER w AS "keep_id",
       row_number() OVER w AS "rank"
  FROM "companies" c
  LEFT JOIN (SELECT "company_id", count(*) AS "n" FROM "jobs" GROUP BY "company_id") j
    ON j."company_id" = c."id"
 WHERE 'https://' || nullif(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(btrim(c."website", E' \t\r\n')), '^https?://', ''), '^www\.', ''), '[?#].*$', ''), '/+$', ''), '') IS NOT NULL
WINDOW w AS (
  PARTITION BY 'https://' || nullif(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(btrim(c."website", E' \t\r\n')), '^https?://', ''), '^www\.', ''), '[?#].*$', ''), '/+$', ''), '')
  ORDER BY (c."ats_type" IS NOT NULL) DESC, coalesce(j."n", 0) DESC, c."id"
);--> statement-breakpoint
UPDATE "companies" k SET
  "slug" = coalesce(k."slug", d."slug"),
  "yc_batch" = coalesce(k."yc_batch", d."yc_batch"),
  "team_size" = coalesce(k."team_size", d."team_size"),
  "industries" = coalesce(k."industries", d."industries"),
  "regions" = coalesce(k."regions", d."regions")
  FROM (
    SELECT DISTINCT ON (m."keep_id") m."keep_id", c."slug", c."yc_batch", c."team_size", c."industries", c."regions"
      FROM "company_merge" m JOIN "companies" c ON c."id" = m."id"
     WHERE m."rank" > 1
     ORDER BY m."keep_id", m."rank"
  ) d
 WHERE k."id" = d."keep_id";--> statement-breakpoint
UPDATE "jobs" j SET "company_id" = m."keep_id"
  FROM "company_merge" m
 WHERE j."company_id" = m."id" AND m."id" <> m."keep_id";--> statement-breakpoint
DELETE FROM "companies" c
 USING "company_merge" m
 WHERE c."id" = m."id" AND m."id" <> m."keep_id";--> statement-breakpoint
UPDATE "companies"
   SET "website" = 'https://' || nullif(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(btrim(website, E' \t\r\n')), '^https?://', ''), '^www\.', ''), '[?#].*$', ''), '/+$', ''), '')
 WHERE "website" IS DISTINCT FROM 'https://' || nullif(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(btrim(website, E' \t\r\n')), '^https?://', ''), '^www\.', ''), '[?#].*$', ''), '/+$', ''), '');--> statement-breakpoint
CREATE UNIQUE INDEX "companies_website_unique" ON "companies" USING btree ("website");--> statement-breakpoint
CREATE INDEX "llm_cache_user_id_idx" ON "llm_cache" USING btree ("user_id");
