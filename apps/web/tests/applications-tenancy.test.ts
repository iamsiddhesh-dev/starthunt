// PATCH /api/applications takes a row id from the request body, so the owner
// check is the only thing between one user and another's tracker.

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applications, users } from "@/db/schema";
import { PATCH, POST } from "@/app/api/applications/route";
import { db } from "@/lib/db";
import { getOrCreateUser } from "@/lib/user";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
vi.mock("@/lib/user", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user")>()),
  getOrCreateUser: vi.fn(),
}));

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

const patch = (id: string) =>
  PATCH(new Request("http://test/api/applications", { method: "PATCH", body: JSON.stringify({ id }) }));

async function seedApplication(userId: string) {
  const [row] = await db
    .insert(applications)
    .values({ userId, companyName: "Acme", status: "applied", appliedAt: new Date() })
    .returning({ id: applications.id });
  return row.id;
}

const statusOf = async (id: string) => {
  const [row] = await db.select().from(applications).where(eq(applications.id, id));
  return row.status;
};

describe("a body that is not one", () => {
  it.each(["{", "null", '{"jobId":"nonsense"}'])("answers 400 to %s", async (body) => {
    vi.mocked(getOrCreateUser).mockResolvedValue(USER_A);
    for (const [method, route] of [["POST", POST], ["PATCH", PATCH]] as const) {
      const res = await route(new Request("http://test/api/applications", { method, body }));
      expect(res.status).toBe(400);
    }
  });
});

describe("PATCH /api/applications", () => {
  let rowOfA: string;

  beforeEach(async () => {
    // applications.user_id is a foreign key, so both users must exist.
    await db.insert(users).values([{ id: USER_A }, { id: USER_B }]).onConflictDoNothing();
    rowOfA = await seedApplication(USER_A);
  });

  it("returns 404 for another user's row and leaves it unchanged", async () => {
    vi.mocked(getOrCreateUser).mockResolvedValue(USER_B);
    const res = await patch(rowOfA);
    expect(res.status).toBe(404);
    expect(await statusOf(rowOfA)).toBe("applied");
  });

  it("advances the owner's row", async () => {
    vi.mocked(getOrCreateUser).mockResolvedValue(USER_A);
    const res = await patch(rowOfA);
    expect(res.status).toBe(200);
    expect(await statusOf(rowOfA)).toBe("followed_up_1");
  });

  it("returns 404 for a missing row and for an id that is not a uuid", async () => {
    vi.mocked(getOrCreateUser).mockResolvedValue(USER_A);
    expect((await patch("33333333-3333-4333-8333-333333333333")).status).toBe(404);
    expect((await patch("not-a-uuid")).status).toBe(404);
  });
});
