// The daily email switch in the account panel. The account is always the
// caller's, never one named in the request.

import { digestState, optIn, optOut } from "@/lib/digest/settings";
import { digestSecret } from "@/lib/digest/token";
import { getOrCreateUser } from "@/lib/user";

export async function GET() {
  // Without the secret no email can carry an unsubscribe link, so none is offered.
  if (!digestSecret()) return Response.json({ eligible: false, enabled: false });
  return Response.json(await digestState(await getOrCreateUser()));
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });

  const userId = await getOrCreateUser();
  if (!body.enabled) await optOut(userId);
  else if (!digestSecret() || !(await optIn(userId))) {
    return Response.json({ error: "Sign in to get the daily email." }, { status: 403 });
  }
  return Response.json({ ok: true, enabled: body.enabled });
}
