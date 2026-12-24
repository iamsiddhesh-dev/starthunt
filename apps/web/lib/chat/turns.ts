// The turn being answered right now (the chat_turns table).
//
// A turn is stored as it happens, not when it ends, so a function that dies
// loses nothing already shown: cards are written to `messages` before they are
// sent, the words so far are kept here, and the next request for the thread
// turns what is left into a reply marked as cut off.

import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { chatTurns } from "@/db/schema";
import { appendMessages, type NewMessage } from "@/lib/chat/conversations";
import { refund, type UsageAction } from "@/lib/usage/quota";

// Past this, the function that was answering cannot still be running: Vercel
// stops it at 60 s (app/api/chat/route.ts).
const LOST_AFTER_SECONDS = 75;
const lostBefore = sql`now() - make_interval(secs => ${LOST_AFTER_SECONDS})`;

/** What stands in for a reply that died after its job cards were shown. */
export const CUT_AFTER_CARDS = "those are the results. my reply got cut off before i could say anything about them.";

export interface TurnCharge {
  action: UsageAction;
  /** The day it was counted on, which a refund needs. */
  day: string;
}

export interface TurnPatch {
  text?: string;
  step?: string | null;
  shown?: boolean;
  charges?: TurnCharge[];
}

export async function startTurn(conversationId: string, charges: TurnCharge[]): Promise<string> {
  const [row] = await db.insert(chatTurns).values({ conversationId, charges }).returning({ id: chatTurns.id });
  return row.id;
}

export async function saveTurn(turnId: string, patch: TurnPatch): Promise<void> {
  await db.update(chatTurns).set(patch).where(eq(chatTurns.id, turnId));
}

/**
 * Store a card or a meme before it is sent. That job cards were shown is
 * recorded in the same step: a turn that dies between two separate writes would
 * be taken for one that showed nothing.
 */
export async function keepShown(turnId: string, conversationId: string, row: NewMessage, cards: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    await appendMessages(conversationId, [row], tx);
    if (cards) await tx.update(chatTurns).set({ shown: true }).where(eq(chatTurns.id, turnId));
  });
}

/** Store the reply and drop the running turn, together or not at all. */
export async function finishTurn(turnId: string, conversationId: string, reply?: NewMessage): Promise<void> {
  await db.transaction(async (tx) => {
    if (reply) await appendMessages(conversationId, [reply], tx);
    await tx.delete(chatTurns).where(eq(chatTurns.id, turnId));
  });
}

// How often a running turn asks whether it should stop.
const STOP_CHECK_MS = 1_000;

/** Ask the turn running on this thread to stop. False if none is. The caller checks ownership. */
export async function askToStop(conversationId: string): Promise<boolean> {
  const rows = await db
    .update(chatTurns)
    .set({ stopAsked: true })
    .where(and(eq(chatTurns.conversationId, conversationId), gte(chatTurns.startedAt, lostBefore)))
    .returning({ id: chatTurns.id });
  return rows.length > 0;
}

/** Calls `onStop` once if they ask this turn to stop. Ends with `signal`. */
export async function watchForStop(turnId: string, signal: AbortSignal, onStop: () => void): Promise<void> {
  while (!signal.aborted) {
    try {
      const [row] = await db.select({ asked: chatTurns.stopAsked }).from(chatTurns).where(eq(chatTurns.id, turnId));
      // No row: the turn has been settled.
      if (!row || signal.aborted) return;
      if (row.asked) return onStop();
    } catch (err) {
      // The next look may work, and a turn nobody can stop still ends.
      console.error("[chat] could not check for a stop:", err);
    }
    await new Promise<void>((resolve) => {
      const next = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", next);
        resolve();
      };
      const timer = setTimeout(next, STOP_CHECK_MS);
      signal.addEventListener("abort", next);
    });
  }
}

/** The reply being written for this thread, if one is. The caller checks ownership. */
export async function runningTurn(conversationId: string): Promise<{ text: string; step: string | null } | null> {
  const [row] = await db
    .select({ text: chatTurns.text, step: chatTurns.step })
    .from(chatTurns)
    .where(and(eq(chatTurns.conversationId, conversationId), gte(chatTurns.startedAt, lostBefore)))
    .orderBy(desc(chatTurns.startedAt))
    .limit(1);
  return row ?? null;
}

/**
 * Settle turns whose function died. Deleting the row is what claims it, so two
 * requests arriving together settle it once. The caller checks ownership.
 */
export async function claimLostTurns(userId: string, conversationId: string): Promise<void> {
  const dead = and(eq(chatTurns.conversationId, conversationId), lt(chatTurns.startedAt, lostBefore));
  // Almost every time there is none, and one read is cheaper than a transaction.
  const [any] = await db.select({ id: chatTurns.id }).from(chatTurns).where(dead).limit(1);
  if (!any) return;

  const lost = await db.transaction(async (tx) => {
    const rows = await tx.delete(chatTurns).where(dead).returning();
    const replies: NewMessage[] = rows
      .filter((turn) => turn.text || turn.shown)
      .map((turn) => ({
        role: "assistant",
        kind: "text",
        content: turn.text || CUT_AFTER_CARDS,
        display: { cut: true },
      }));
    if (replies.length) await appendMessages(conversationId, replies, tx);
    return rows;
  });

  // Nothing of these reached the screen, so they cost nothing.
  for (const turn of lost.filter((t) => !t.text && !t.shown)) {
    for (const charge of turn.charges as TurnCharge[]) {
      await refund(userId, charge.action, { allowed: true, used: 0, limit: 0, exempt: false, chargedDay: charge.day });
    }
  }
}
