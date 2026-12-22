"use client";

// Open-ended conversation. The old fixed 6-step script is gone: the agent
// (lib/chat/agent.ts) decides what to say and when to act, and the thread never
// reaches a terminal state — the composer stays live after results, drafts, or
// anything else, so the user can keep going indefinitely.
//
// The thread lives on the SERVER since Phase B. It used to be a useRef here,
// replayed to a stateless /api/chat every turn, which meant a refresh, a tab
// close or the back button destroyed the whole conversation. Now this component
// loads it on mount and sends only what is new. Resume upload still goes
// through /api/profile (a file can't travel in a chat message), and its outcome
// is narrated back into the thread so the agent can react to it next turn.
//
// What is on screen is decided by thread.ts. This component sends, streams, and
// picks a turn back up after a reload or a dropped connection.

import { uploadNarration } from "@/lib/chat/narration";
import type { ChatAction } from "@starthunt/core";
import { useEffect, useReducer, useRef, useState } from "react";
import { fetchThread, streamTurn } from "./api";
import ChatThread from "./ChatThread";
import Composer, { type ComposerHandle } from "./Composer";
import SinceLastVisit from "./SinceLastVisit";
import { emptyThread, reduceThread, type StoredMessage } from "./thread";
import type { AttachKind } from "./types";

// Pre-filled into the composer when the panel opens — the user confirms by
// hitting Enter/Send, nothing is sent automatically. Every REPLY after this is
// LLM-generated (see lib/chat/agent.ts's system prompt); this is just the seed
// that kicks off the very first turn, since there's no prior message for the
// agent to react to yet.
export const OPENER_DRAFT = "hey — i'm here, help me find startup jobs";

// How often a turn that is running elsewhere is asked after.
const POLL_MS = 1_500;

const DROPPED = "lost you there — connection dropped. try that again?";

interface ConversationPanelProps {
  /**
   * Which thread to open. Null means "whichever they were last in", which is
   * what a normal mount wants. A specific id is what "new chat" passes, and is
   * why this is a prop at all: the panel used to always resume the most recent
   * thread, which after archiving one would have resumed the thread BEFORE it
   * rather than the empty one just created.
   */
  conversationId?: string | null;
  /** Reports the live thread id up, so the account menu knows what to archive. */
  onConversationChange?: (id: string | null) => void;
}

export default function ConversationPanel({
  conversationId = null,
  onConversationChange,
}: ConversationPanelProps) {
  const [thread, dispatch] = useReducer(reduceThread, emptyThread);
  const [busy, setBusy] = useState(false);
  // Blocks the composer until the stored thread is on screen, so a fast typer
  // cannot start a second conversation in the half-second before their first
  // one loads.
  const [loading, setLoading] = useState(true);
  // Set when they send, so the thread jumps down to it.
  const [sends, setSends] = useState(0);

  // The one piece of conversation state the client still holds: which thread
  // this is. Everything in it lives in Postgres. A ref rather than state
  // because runTurn reads it in the same tick it is set — the first turn of a
  // new thread learns the id from the stream itself.
  const conversationIdRef = useRef<string | null>(conversationId);
  // The last thing sent, to send again if it never arrived.
  const lastSentRef = useRef<{ message: string; displayText?: string } | null>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const aliveRef = useRef(true);

  // Kept in a ref so the mount effect below can call it without listing it as a
  // dependency and re-running the whole thread load every time the parent
  // hands down a new closure.
  const onChangeRef = useRef(onConversationChange);
  useEffect(() => {
    onChangeRef.current = onConversationChange;
  }, [onConversationChange]);

  // Every write to conversationIdRef goes through here, so the parent can never
  // be holding an id the panel has already moved on from.
  function setConversationId(id: string | null) {
    conversationIdRef.current = id;
    onChangeRef.current?.(id);
  }

  // Wait for a turn that is being answered without us: after a reload, or a
  // dropped connection. Each look updates the words and the step.
  async function follow(id: string) {
    setBusy(true);
    try {
      while (aliveRef.current) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        const { messages, running } = await fetchThread(id);
        if (!aliveRef.current) return;
        dispatch({ type: "loaded", messages, running });
        if (!running) return;
      }
    } catch (err) {
      console.error("[chat] could not follow the running turn:", err);
      dispatch({ type: "note", text: DROPPED, retry: true });
    } finally {
      setBusy(false);
    }
  }

  // Load the thread this panel is for: the one named by the prop, or the most
  // recent live one when there is no prop. Runs once, when the panel opens —
  // which is also what makes the back-to-hero-and-re-enter round trip work,
  // since this component unmounts with the chat stage. "New chat" remounts it
  // with a key, so this runs again for the new thread.
  useEffect(() => {
    let cancelled = false;
    aliveRef.current = true;

    (async () => {
      try {
        let openId = conversationId;

        if (!openId) {
          const listRes = await fetch("/api/conversations");
          if (!listRes.ok) return;
          const { conversations } = (await listRes.json()) as {
            conversations: { id: string }[];
          };
          // Archived threads are already excluded server-side, so the most
          // recent live one is the one they were last in.
          openId = conversations[0]?.id ?? null;
        }
        if (!openId || cancelled) return;

        const { messages, running } = await fetchThread(openId);
        if (cancelled) return;

        setConversationId(openId);
        dispatch({ type: "loaded", messages, running });
        if (running) void follow(openId);
      } catch (err) {
        // An empty panel is a survivable failure — they can still type, and the
        // first turn will start a fresh thread. Losing the old one silently is
        // not great, so it goes in the console.
        console.error("[chat] could not load the stored conversation:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      aliveRef.current = false;
    };
  }, [conversationId]);

  // One agent turn. The server stores both sides as it goes, so when the stream
  // is lost, what happened is read back from the thread.
  async function runTurn(request: { message?: string; displayText?: string; retry?: boolean }) {
    setBusy(true);
    let ended = false;
    try {
      ended = await streamTurn({ conversationId: conversationIdRef.current, ...request }, (event) => {
        // Sent once, on the turn that created the thread. Without it the next
        // message would start another one.
        if (event.type === "conversation") setConversationId(event.conversationId);
        dispatch(event);
        // The turn is stored before its ending is sent, so they can type again.
        if (event.type === "text" || event.type === "error") setBusy(false);
      });
    } catch (err) {
      console.error("[chat] turn request failed:", err);
    }
    if (!ended) await recover();
    setBusy(false);
  }

  // The stream stopped without an ending. The turn may well still be running.
  async function recover() {
    const id = conversationIdRef.current;
    if (id) {
      try {
        const { messages, running } = await fetchThread(id);
        if (running) {
          dispatch({ type: "loaded", messages, running });
          return follow(id);
        }
      } catch {
        // Still offline: the button below asks again.
      }
    }
    dispatch({ type: "note", text: DROPPED, retry: true });
  }

  // "try again": find out how far it got, then ask for only what is missing.
  async function tryAgain() {
    const id = conversationIdRef.current;
    const last = lastSentRef.current;
    setBusy(true);
    setSends((n) => n + 1);
    let stored: StoredMessage[] = [];
    try {
      if (id) {
        const { messages, running } = await fetchThread(id);
        stored = messages;
        if (running) {
          dispatch({ type: "loaded", messages, running });
          return follow(id);
        }
      }
    } catch (err) {
      console.error("[chat] could not reload the thread:", err);
      dispatch({ type: "note", text: DROPPED, retry: true });
      setBusy(false);
      return;
    }

    const theirs = [...stored].reverse().find((m) => m.role === "user");
    const arrived = !last || theirs?.text === (last.displayText ?? last.message);
    if (!arrived) {
      // It never reached the server, so it is sent as new.
      dispatch({ type: "loaded", messages: stored, running: null });
      dispatch({ type: "said", text: last.displayText ?? last.message });
      return runTurn(last);
    }
    dispatch({ type: "loaded", messages: stored, running: null });
    const end = stored.at(-1);
    if (end && (end.role === "user" || end.kind !== "text" || end.cut)) return runTurn({ retry: true });
    // The reply had arrived after all, and is now on screen.
    setBusy(false);
  }

  async function send(message: string, displayText?: string) {
    lastSentRef.current = { message, displayText };
    await runTurn({ message, displayText });
  }

  async function handleSubmit(value: string) {
    dispatch({ type: "said", text: value });
    setSends((n) => n + 1);
    await send(value);
  }

  function handleAction(action: ChatAction) {
    if (action === "attach-resume") return composerRef.current?.attachResume();
    void handleSubmit("remote only, search again.");
  }

  // Resume upload. Parsed server-side, then the result is narrated into the
  // thread as a user turn so the agent responds to it naturally rather than the
  // UI printing a canned confirmation.
  //
  // The narration and the bubble differ, which is what `displayText` is for:
  // the model is told what was actually parsed out of the file, the user sees
  // "📎 cv.pdf". Storing both is why a reload shows the attachment again
  // instead of the "(system: …)" line the model was given.
  async function handleAttach(file: File, attachKind: AttachKind) {
    const label = attachKind === "linkedin" ? "linkedin pdf" : "resume";
    const bubble = `📎 ${file.name}`;
    dispatch({ type: "said", text: bubble });
    setSends((n) => n + 1);
    setBusy(true);

    const form = new FormData();
    form.set(attachKind, file);

    try {
      const res = await fetch("/api/profile", { method: "POST", body: form });
      const json = await res.json();
      await send(uploadNarration(label, { ...json, ok: res.ok }), bubble);
    } catch (err) {
      setBusy(false);
      dispatch({ type: "note", text: `upload failed: ${(err as Error).message}`, retry: false });
    }
  }

  return (
    <>
      {/* Out of the way once they are talking. */}
      {sends === 0 && !busy && !loading && <SinceLastVisit onSearch={() => handleSubmit("search for new roles for me again.")} />}
      <ChatThread thread={thread} busy={busy} sends={sends} onRetry={tryAgain} onAction={handleAction} />
      <Composer
        ref={composerRef}
        // Composer seeds its textarea from initialValue on FIRST render only,
        // so without a remount here the opener would never appear: the first
        // render happens while the stored thread is still loading, when there
        // is nothing to seed yet. Remounting is free — the box is empty and
        // disabled for that whole window.
        key={loading ? "loading" : "ready"}
        disabled={busy || loading}
        initialValue={!loading && thread.messages.length === 0 ? OPENER_DRAFT : undefined}
        onSubmit={handleSubmit}
        onAttach={handleAttach}
      />
    </>
  );
}
