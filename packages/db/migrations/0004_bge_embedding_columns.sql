ALTER TABLE "jobs" ADD COLUMN "embedding_bge" vector(1024);--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "embedding_bge" vector(1024);