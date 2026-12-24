// Conversational chat endpoint. Takes ONE new message, runs one agent turn, and
// streams newline-delimited JSON back (the events are ChatEvent in
// @starthunt/core).
//
// The turn is saved as it happens (lib/chat/turns.ts): a card before it is sent,
// the words so far about once a second. A function that dies, or a tab that
// closes, loses nothing the user was shown.
//
// Stateful since Phase B. The client used to own the transcript and resend the
// whole thing every turn, which meant a refresh destroyed the conversation and
// every older message was re-summarized from scratch on every single turn. The
// thread now lives in Postgres (lib/chat/conversations.ts) and the request body
// carries only what is new.

import { MAX_MESSAGE_CHARS, withoutNul, type ChatAction, type ChatEvent } from "@starthunt/core";
import type { ModelMessage } from "ai";
import { after } from "next/server";
import { runChatTurn, type AgentEvent } from "@/lib/chat/agent";
import {
  appendMessages,
  createConversation,
  ensureTitle,
  loadOwnedConversation,
  loadTurnContext,
  recentMemeIds,
  reviveConversation,
  storeSummary,
  type NewMessage,
} from "@/lib/chat/conversations";
import {
  claimLostTurns,
  finishTurn,
  keepShown,
  runningTurn,
  saveTurn,
  startTurn,
  watchForStop,
  type TurnCharge,
} from "@/lib/chat/turns";
import { agentErrorMessage } from "@/lib/chat/errors";
import { topMatchesLine } from "@/lib/chat/top-matches";
import { jobsLine } from "@/lib/chat/jobs-line";
import type { RankedMatch } from "@/lib/agent/match";
import { summarizeTurns } from "@/lib/chat/summarize";
import { getOrCreateUser, UUID_RX } from "@/lib/user";
import { keyringFor, touchKeys } from "@/lib/keys/store";
import { redactApiKeys } from "@/lib/keys/redact";
import { providersUsingCallerKeys } from "@/lib/llm";
import { consume, quotaMessage, refund, type QuotaVerdict } from "@/lib/usage/quota";
import { chargeTokens, tokenBudget, tokenBudgetMessage, tokenMeter } from "@/lib/usage/tokens";
import { withUsageSink } from "@/lib/llm/usage";
import { db } from "@/lib/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { reportError } from "@/lib/report";
import { traceRequest } from "@/lib/llm/trace";

// Vercel Hobby caps a serverless function at 60s, and past that the platform
// kills the request mid-stream with no chance to say anything. The turn budget
// below sits under it deliberately, so the deadline is ours and the user gets a
// sentence instead of a dead connection.
export const maxDuration = 60;

// Nothing here should ever take minutes. Users reported 2-3 minute waits: the
// provider chain walking its retry sleeps, with no ceiling on the total. This
// is that ceiling, and it covers the WHOLE turn — summarization included, since
// that is an LLM call too and it happens before the agent even starts.
const TURN_DEADLINE_MS = 45_000;

interface ChatRequest {
  // Absent on the very first message of a thread; the route creates one and
  // sends the id back as the first stream event.
  conversationId?: string | null;
  message?: string;
  // What the USER should see in place of `message`, when the two differ. Only
  // the resume-upload path uses it: the model is told what was parsed out of
  // the file, the user sees "📎 cv.pdf".
  displayText?: string;
  // Answer the last message again, without storing it a second time: for a
  // reply that was cut off or never came.
  retry?: boolean;
}

// How many raw messages go to the model verbatim. Everything older is folded
// into the conversation's rolling summary, so per-turn cost is flat no matter
// how long the thread runs. Dropped from 12 in Phase B's token diet — the
// summary is now cumulative and actually carries the older context, where the
// old one was rebuilt from scratch and thrown away every turn.
const RAW_KEEP = 8;

// Bounded fallback for the turn where summarization fails. The messages that
// have fallen out of the window are in neither the summary nor the window, so
// sending only RAW_KEEP would quietly drop them; sending everything pending
// would grow without limit if the provider stays down. Twice the window keeps
// the recent past on a bad turn without risking the TPM ceiling, and
// summaryThrough is left alone so the next turn folds them properly.
const DEGRADED_KEEP = RAW_KEEP * 2;

// The most the summary may take out of the turn, so the reply still has time.
const SUMMARY_BUDGET_MS = 15_000;

// How often the words written so far are saved.
const TEXT_SAVE_MS = 1_000;

// Said to the model, not stored: it is asked to answer a message it half answered.
const ANSWER_AGAIN = "(system: your last reply got cut off before the end. answer my last message again.)";

// All of a reply that was stopped before its first word. A turn always ends in
// words, or the thread would offer to answer the message again.
const STOPPED = "Stopped.";

class StoppedByUser extends Error {
  override name = "AbortError";
}

type StoredTurn = { role: string; kind: string; content: string; display?: unknown };

const wasCut = (row: StoredTurn) => !!(row.display as { cut?: boolean } | null)?.cut;

const ndjson = { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" };

/**
 * A refusal is a normal reply in the agent's voice, so the status stays 200.
 * A guest gets a button to sign in, which raises the limit they hit.
 */
const refused = (message: string, isAnonymous = false) => {
  const events: ChatEvent[] = [{ type: "error", message }];
  if (isAnonymous) events.push({ type: "actions", actions: ["sign-in"] });
  return new Response(events.map((e) => JSON.stringify(e) + "\n").join(""), { headers: ndjson });
};

const toModelMessages = (rows: StoredTurn[]): ModelMessage[] =>
  rows.map((m) => ({
    role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
    content: m.content,
  }));

export async function POST(req: Request) {
  const deadlineAt = Date.now() + TURN_DEADLINE_MS;
  const trace = traceRequest("chat turn");
  const body = (await req.json().catch(() => null)) as ChatRequest | null;
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  // Redacted at the very edge, before anything else touches it — the message is
  // stored before the turn runs (see below) and then replayed to the providers
  // as history on every later turn, so a key that gets past this line is
  // already burned. The system prompt tells the agent never to ASK for a key;
  // this is what handles someone pasting one regardless. See lib/keys/redact.ts.
  const rawMessage = typeof body.message === "string" ? withoutNul(body.message).trim() : "";
  const message = redactApiKeys(rawMessage);
  if (message !== rawMessage) {
    // Worth a line, without the key in it: it means a user tried to hand us a
    // credential in the chat, which is a UX signal as much as a security one.
    console.warn("[chat] redacted an api key from an inbound message");
  }
  const displayText = redactApiKeys(
    typeof body.displayText === "string" ? withoutNul(body.displayText).trim() : "",
  );

  const retry = body.retry === true;
  if (!message && !retry) {
    return Response.json({ error: "message is required." }, { status: 400 });
  }
  // The box in the chat says so before it is sent. This is for anything else.
  if (message.length > MAX_MESSAGE_CHARS || displayText.length > MAX_MESSAGE_CHARS) {
    return refused(`That's too long for me to read in one go. Keep it under ${MAX_MESSAGE_CHARS.toLocaleString("en-US")} characters.`);
  }

  // Resolved before the stream opens: getOrCreateUser may set the identity
  // cookie, and HTTP won't accept a Set-Cookie once the body starts streaming.
  // Everything below it — loading the thread, appending the user turn, rolling
  // the summary — is new Phase B work that runs in the same request scope and
  // must STAY above the ReadableStream for the same reason. None of it touches
  // cookies itself, but inserting the user resolution below any of it would.
  const userId = await getOrCreateUser();

  // Their own provider keys, if they brought any (SCALE-PLAN D.1). Read here
  // rather than inside runChatTurn for the same reason userId is: it is a
  // database read, and the stream below runs after the headers are gone.
  // Plaintext, server-only, alive for this request only — it is handed to
  // lib/llm and to nothing else.
  const callerKeys = await keyringFor(userId);

  // Ownership first, and read-only: a request for a thread that is not theirs
  // costs nothing. 404 rather than 403 on someone else's thread — a 403
  // confirms the id exists. Same rule as /api/drafts after Phase 0.
  const requestedId = typeof body.conversationId === "string" ? body.conversationId : null;
  let existing: Awaited<ReturnType<typeof loadOwnedConversation>> | null = null;
  if (requestedId) {
    existing = UUID_RX.test(requestedId) ? await loadOwnedConversation(userId, requestedId) : null;
    if (!existing) {
      return Response.json({ error: "Not found." }, { status: 404 });
    }
    // Before anything is added to the thread, so what a dead turn left behind
    // comes first.
    await claimLostTurns(userId, existing.id);
  }

  if (retry) {
    const pending = existing ? await loadTurnContext(existing.id, existing.summaryThrough) : [];
    if (!pending.some((m) => m.role === "user")) {
      return Response.json({ error: "Nothing to answer again." }, { status: 400 });
    }
    // Another tab, or a retry pressed twice.
    if (await runningTurn(existing!.id)) return refused("Still writing that one, give me a second.");
  }

  // Quota, BEFORE the thread is touched (SCALE-PLAN D.2). Deliberately ahead of
  // createConversation/appendMessages: a refused turn never happened, and
  // storing the user's message first would leave them a thread with a dangling
  // unanswered line every time they hit the cap. That is the opposite of the
  // Phase B rule just below, where a message IS stored before a turn that might
  // fail — the difference is that a failed turn was attempted and a refused one
  // was not.
  const [account] = await db
    .select({ isAnonymous: users.isAnonymous })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const isAnonymous = account?.isAnonymous ?? true;

  const quota = await consume(userId, "chat_turn", { isAnonymous, caller: callerKeys });
  if (!quota.allowed) {
    console.log(`[chat] quota refused ${userId}: ${quota.used}/${quota.limit} chat turns today`);
    // A one-event ndjson stream rather than a 429. The client renders `error`
    // events as an ordinary agent bubble (see ConversationPanel), so the user
    // gets a sentence in the agent's voice instead of a status code — which is
    // exactly what SCALE-PLAN's verification asks for. Status stays 200
    // because the request was understood and answered; the answer is no.
    return refused(quotaMessage("chat_turn", isAnonymous), isAnonymous);
  }

  // The day's token budget (lib/usage/tokens.ts). Checked after the turn quota
  // so a refusal here hands that turn back.
  const budget = await tokenBudget(userId, { isAnonymous, caller: callerKeys });
  if (!budget.allowed) {
    await refund(userId, "chat_turn", quota);
    console.log(`[chat] token budget refused ${userId}: ${budget.used}/${budget.limit} tokens today`);
    return refused(tokenBudgetMessage(isAnonymous), isAnonymous);
  }
  // Adds up every model call this request makes on the shared keys, summary
  // included, and charges it once the turn has settled.
  const meter = tokenMeter();

  let conversationId: string;
  let priorSummary: string | undefined;
  let summaryThrough = 0;
  let created = false;

  if (existing) {
    conversationId = existing.id;
    priorSummary = existing.summary ?? undefined;
    summaryThrough = existing.summaryThrough;

    // A turn arriving on a thread that "new chat" already archived, which is
    // what a second tab left open on it produces. Storing into it instead would
    // put their message somewhere no listing shows and the 30-day sweep will
    // eventually delete, with nothing erroring in between.
    if (existing.archivedAt) await reviveConversation(conversationId);
  } else {
    conversationId = await createConversation(userId, displayText || message);
    created = true;
  }

  // The user's turn is stored BEFORE the agent runs, not after. If the turn
  // fails or the deadline fires, what they typed is still in the thread — the
  // alternative loses their message on exactly the turns that already went
  // badly.
  if (!retry) {
    await appendMessages(conversationId, [
      {
        role: "user",
        kind: "text",
        content: message,
        ...(displayText && displayText !== message ? { display: { text: displayText } } : {}),
      },
    ]);
    if (!created) await ensureTitle(conversationId, displayText || message);
  }

  // From here the turn is visible as running, and can be recovered if this
  // function dies.
  const charges: TurnCharge[] = quota.chargedDay ? [{ action: "chat_turn", day: quota.chargedDay }] : [];
  const turnId = await startTurn(conversationId, charges);

  // Ends the turn's work: at the deadline, when they press stop, or once it is
  // settled. The reason says which.
  const abort = new AbortController();
  const stopped = () => abort.signal.reason instanceof StoppedByUser;
  void watchForStop(turnId, abort.signal, () => abort.abort(new StoppedByUser("They stopped the reply.")));

  // Everything not yet folded into the summary, oldest first.
  const pending = await loadTurnContext(conversationId, summaryThrough);
  // Answering again: the half reply is left out, and if something else of that
  // turn was shown (cards), the model is told why it is being asked twice. Only
  // what the model reads changes; the summary still counts stored rows.
  const toHistory = (rows: StoredTurn[]): ModelMessage[] => {
    if (!retry) return toModelMessages(rows);
    const whole = rows.filter((m) => !wasCut(m));
    if (whole.at(-1)?.role !== "user") whole.push({ role: "user", kind: "text", content: ANSWER_AGAIN });
    return toModelMessages(whole);
  };

  let summary = priorSummary;
  let history: ModelMessage[];

  if (pending.length > RAW_KEEP) {
    const fold = pending.slice(0, pending.length - RAW_KEEP);
    history = toHistory(pending.slice(-RAW_KEEP));
    try {
      const signal = AbortSignal.any([
        abort.signal,
        AbortSignal.timeout(Math.max(1_000, Math.min(SUMMARY_BUDGET_MS, deadlineAt - Date.now()))),
      ]);
      const rolled = await trace.run(() =>
        withUsageSink(meter.sink, () =>
          summarizeTurns(toModelMessages(fold), priorSummary, { caller: callerKeys, signal }),
        ),
      );
      summary = rolled;
      // Written only once the fold actually succeeded, and with exactly the
      // count it covers. Advancing this without a stored summary that reaches
      // that far is how the agent silently forgets things.
      //
      // A false return means a concurrent turn had already folded further, so
      // this fold was redundant and was dropped. `summary` still holds what was
      // just computed, which is correct for THIS turn's prompt — it covers the
      // same messages either way; it is only the stored watermark that keeps
      // the other turn's further-along version.
      const kept = await storeSummary(conversationId, rolled, summaryThrough + fold.length);
      if (!kept) {
        console.warn(
          `[chat] rolling summary not stored: another turn on ${conversationId} folded further first.`,
        );
      }
    } catch (err) {
      // Summarization is an optimization, not a requirement. Keep the previous
      // summary, do NOT advance summaryThrough, and widen the raw window so the
      // unfolded messages are not lost from this turn's context entirely.
      if (!stopped()) {
        console.error("[chat] rolling summary failed, degrading to a wider window:", err);
        reportError(err, "rolling summary");
      }
      history = toHistory(pending.slice(-DEGRADED_KEEP));
    }
  } else {
    history = toHistory(pending);
  }

  const memeIds = await recentMemeIds(conversationId);

  const encoder = new TextEncoder();
  // Nobody is reading once the tab is closed, but the turn carries on and is
  // saved, so the function has to be kept alive until it has.
  let closed = false;
  let done: (charged?: Promise<unknown>) => void = () => {};
  const finished = new Promise<unknown>((resolve) => (done = resolve));
  try {
    after(() => finished);
  } catch {
    // Not inside a request (a test).
  }

  const stream = new ReadableStream({
    async start(controller) {
      const enqueue = (event: ChatEvent) => {
        if (!closed) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };

      // Saves to the running turn, one after another, so a later one never
      // lands before an earlier one. A failed save must not fail the turn.
      let saves = Promise.resolve();
      const save = (patch: Parameters<typeof saveTurn>[1]) => {
        saves = saves.then(() => saveTurn(turnId, patch)).catch((err) => reportError(err, "save running turn"));
      };
      // Cards and memes, stored in the order they were shown.
      let cards = Promise.resolve();
      const show = (event: ChatEvent, row: NewMessage, hasCards = false) => {
        cards = cards.then(async () => {
          try {
            await keepShown(turnId, conversationId, row, hasCards);
          } catch (err) {
            console.error("[chat] failed to persist a card:", err);
            reportError(err, "persist turn");
          }
          enqueue(event);
        });
        return cards;
      };

      // The words of the reply the user has been sent.
      let written = "";
      let savedAt = 0;
      // Set once the turn is settled: an abandoned one may still be working.
      let over = false;
      // What to hand back if the turn fails. Job cards are the one thing worth
      // paying for on their own: once they are on screen, the charges stand.
      const searchCharges: QuotaVerdict[] = [];
      let cardsDelivered: RankedMatch[] = [];

      const send = (event: AgentEvent): void | Promise<void> => {
        if (over) return;
        switch (event.type) {
          case "text-delta":
            written += event.delta;
            enqueue(event);
            if (Date.now() - savedAt >= TEXT_SAVE_MS) {
              savedAt = Date.now();
              save({ text: written });
            }
            return;
          case "text-drop":
            written = "";
            save({ text: "" });
            return enqueue(event);
          case "step":
            save({ step: event.message });
            return enqueue(event);
          case "jobs":
            if (event.jobs.length) cardsDelivered = event.jobs;
            // A search that found nothing is stored for the model to see, but
            // puts nothing on screen.
            return show(event, {
              role: "assistant",
              kind: "jobs",
              content: jobsLine(event.jobs),
              display: {
                // Ids only. persistRun writes every field of a match to the
                // `matches` table already; the cards are rehydrated by joining
                // matches -> jobs -> companies. A result whose persist failed has
                // no matchId and simply will not survive a reload — the same
                // rows that already gate the draft button.
                matchIds: event.jobs.map((j) => j.matchId).filter((id): id is string => typeof id === "string"),
              },
            }, event.jobs.length > 0);
          case "meme":
            return show(event, {
              role: "assistant",
              kind: "meme",
              // Without this line the agent has no record of having sent a meme
              // and will send another next turn, which is exactly the spam the
              // pacing rule exists to stop.
              content: `(sent a meme: ${event.alt ?? "reaction image"})`,
              display: { url: event.url, alt: event.alt, caption: event.caption, memeId: event.memeId },
            });
          default:
            return enqueue(event);
        }
      };

      // The client needs the id before it can send a second message, and this
      // is the only place it exists. First event on the wire, deliberately.
      if (created) enqueue({ type: "conversation", conversationId });

      // Two mechanisms, because one isn't enough. The signal cancels an
      // in-flight model call; the race caps the turn even when the time is
      // being spent somewhere a signal can't reach — a slow database query
      // inside a tool, or a provider socket that never answers.
      const remaining = Math.max(1_000, deadlineAt - Date.now());
      const timer = setTimeout(() => {
        const err = new Error(`Chat turn exceeded ${TURN_DEADLINE_MS}ms.`);
        err.name = "TimeoutError";
        abort.abort(err);
      }, remaining);
      const ended = new Promise<never>((_, reject) => {
        const end = () => reject(abort.signal.reason);
        if (abort.signal.aborted) end();
        else abort.signal.addEventListener("abort", end, { once: true });
      });
      // A search charged after the turn was given up on, being handed back.
      let lateRefund: Promise<unknown> = Promise.resolve();

      const turn = trace.run(() => withUsageSink(meter.sink, () => runChatTurn({
        history,
        emit: send,
        userId,
        summary,
        recentMemeIds: memeIds,
        signal: abort.signal,
        isAnonymous,
        callerKeys,
        onSearchCharge: (charge) => {
          if (over) {
            if (!stopped()) lateRefund = refund(userId, "search", charge);
            return;
          }
          searchCharges.push(charge);
          if (charge.chargedDay) {
            charges.push({ action: "search", day: charge.chargedDay });
            save({ charges });
          }
        },
      })));
      // Charged when the turn settles, even one abandoned at the deadline: the
      // provider counted those tokens whether or not anyone read the answer.
      const charged = turn.then(
        () => chargeTokens(userId, meter.total),
        () => chargeTokens(userId, meter.total),
      );
      // Whichever side loses the race must not reject unhandled: past the
      // deadline the turn keeps running and will reject on the abort, long
      // after the user has already been told. Still logged — when a turn blows
      // the deadline, why it was slow is the only thing worth knowing.
      turn.catch((err) => {
        if (!stopped()) console.error("[chat] abandoned turn later failed:", err);
      });

      let reply: { text: string; cut?: boolean; stopped?: boolean } | undefined;
      let failure: string | undefined;
      let actions: ChatAction[] = [];
      try {
        const result = await Promise.race([turn, ended]);
        const { text } = result;
        actions = result.actions ?? [];
        // Only on a turn that actually completed. Bookkeeping for the "last
        // used" line in the usage panel; deliberately not awaited on the error
        // path, where the key may be exactly what failed.
        void touchKeys(userId, providersUsingCallerKeys(callerKeys));
        // Empty text is handled inside runChatTurn now, by looking at what the
        // turn actually did — the old canned nudge line here is what users were
        // getting instead of their results.
        reply = { text };
        trace.end("ok");
      } catch (err) {
        // A stopped turn is not handed back: stopping would be a way around the
        // limits, and the models had started on it.
        const byThem = stopped();
        trace.end(byThem ? "ok" : "error");
        // Without cards the search gave them nothing.
        if (!byThem && !cardsDelivered.length) {
          for (const charge of searchCharges) await refund(userId, "search", charge);
        }
        // The real error goes to the server log; the user gets one line in the
        // agent's voice. A provider's message must never reach a chat bubble.
        const apology = byThem ? "" : agentErrorMessage(err, "turn failed");
        if (byThem && (written || !cardsDelivered.length)) {
          reply = written ? { text: written, stopped: true } : { text: STOPPED };
        } else if (written) {
          // Part of a reply is on screen. Keep it, and say that is all of it.
          reply = { text: written, cut: true };
        } else if (cardsDelivered.length > 0) {
          // The search worked and only the words about it failed, which is
          // likely right after one: the re-rank has just spent the minute's
          // tokens. An error under the results would read as a failed search.
          reply = { text: topMatchesLine(cardsDelivered) };
        } else {
          // Deliberately NOT stored: an error line is this request failing, not
          // something the agent said, and replaying it into the model next turn
          // would have it apologising for an outage the user already saw.
          failure = apology;
          // Awaited before the stream closes, for the same reason as below.
          await refund(userId, "chat_turn", quota);
        }
      } finally {
        over = true;
        clearTimeout(timer);
        abort.abort();
        // Awaited before the stream closes. On a serverless platform the
        // isolate can be frozen the moment the response completes, so an
        // un-awaited write here is a write that sometimes does not happen.
        await cards;
        await saves;
        try {
          await finishTurn(
            turnId,
            conversationId,
            reply && {
              role: "assistant",
              kind: "text",
              content: reply.text,
              ...(reply.cut ? { display: { cut: true } } : {}),
              ...(reply.stopped ? { display: { stopped: true } } : {}),
            },
          );
        } catch (err) {
          // The user still gets the reply; losing it from history is bad but not
          // worth turning a successful turn into an error.
          console.error("[chat] failed to persist turn:", err);
          reportError(err, "persist turn");
        }
        if (reply) {
          const { text, ...how } = reply;
          enqueue({ type: "text", message: text, ...how });
        }
        if (actions.length) enqueue({ type: "actions", actions });
        if (failure) enqueue({ type: "error", message: failure, retry: true });
        if (!closed) controller.close();
        closed = true;
        done(charged.then(() => lateRefund));
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, { headers: ndjson });
}
