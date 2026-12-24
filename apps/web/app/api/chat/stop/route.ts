// Stop the reply being written in one thread. The function writing it sees this
// within about a second (watchForStop in lib/chat/turns.ts) and ends the turn.
// Closing the tab or losing the connection does not stop a turn: only this does.

import { loadOwnedConversation } from "@/lib/chat/conversations";
import { askToStop } from "@/lib/chat/turns";
import { getOrCreateUser, UUID_RX } from "@/lib/user";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { conversationId?: unknown } | null;
  const id = body?.conversationId;
  if (typeof id !== "string") return Response.json({ error: "conversationId is required." }, { status: 400 });

  const userId = await getOrCreateUser();
  // 404 for someone else's thread too: a 403 would confirm that it exists.
  if (!UUID_RX.test(id) || !(await loadOwnedConversation(userId, id))) {
    return Response.json({ error: "Not found." }, { status: 404 });
  }
  // False when nothing is running: it has ended, or is not stored yet.
  return Response.json({ stopping: await askToStop(id) });
}
