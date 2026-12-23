// What the chat shows someone who has come back (lib/chat/since.ts).

import { sinceLastVisit } from "@/lib/chat/since";
import { getOrCreateUser } from "@/lib/user";

export async function GET() {
  return Response.json(await sinceLastVisit(await getOrCreateUser()));
}
