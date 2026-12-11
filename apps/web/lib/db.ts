import { createDb } from "@starthunt/db";

export const db = createDb(process.env.DATABASE_URL!);
