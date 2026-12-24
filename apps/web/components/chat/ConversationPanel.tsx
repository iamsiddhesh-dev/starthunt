"use client";

// Open-ended conversation: the agent (lib/chat/agent.ts) decides what to say and
// when to act, and the thread never reaches a last step.
//
// The thread lives on the server, so this component loads it on mount and sends
// only what is new. A file goes through /api/profile (it can't travel in a chat
// message), and what was read from it is narrated back into the thread so the
// agent can react. A file that is not taken is answered here, with no turn.
//
// What is on screen is decided by thread.ts. This component sends, streams, and
// picks a turn back up after a reload or a dropped connection.

import type { ChatAction } from "@starthunt/core";
import { useEffect, useReducer, useRef, useState, type ComponentProps } from "react";
import ArrivalLine from "@/components/hunt/ArrivalLine";
import { uploadNarration } from "@/lib/chat/narration";
import { track } from "@/lib/events";
import { askToStop, fetchThread, hadChat, rememberHasChat, streamTurn } from "./api";
import ChatThread from "./ChatThread";
import Composer, { type ComposerHandle } from "./Composer";
import JobPanel from "./JobPanel";
import SinceLastVisit from "./SinceLastVisit";
import { emptyThread, reduceThread, type StoredMessage } from "./thread";
import type { AttachKind, RankedMatch } from "./types";
import { useOnline } from "./useOnline";
import { FILE_MARK, MAX_UPLOAD_BYTES, uploadProblem } from "./words";

// How often a turn that is running elsewhere is asked after.
const POLL_MS = 1_500;

// How long before a stop the server had no turn for is asked again.
const STOP_AGAIN_MS = 700;

const DROPPED = "Lost you there, connection dropped. Try that again?";

interface ConversationPanelProps {
  /** Which thread to open. Null means whichever they were last in. */
  conversationId?: string | null;
  /** The chat they left for Google from, opened if it is still theirs. */
  returnTo?: string | null;
  /** The line saying what just happened, above the chat. */
  notice?: Omit<ComponentProps<typeof ArrivalLine>, "onAttach"> | null;
  /** They said something or attached a file. */
  onSend?: () => void;
  /** A visitor who has not signed in. */
  guest: boolean;
  /** Reports the live thread id up, so "new chat" knows what to archive. */
  onConversationChange?: (id: string | null) => void;
  /** Whether anything has been said yet. */
  onEmptyChange?: (empty: boolean) => void;
  onSignIn: () => void;
}

export default function ConversationPanel({
  conversationId = null,
  returnTo = null,
  notice = null,
  onSend,
  guest,
  onConversationChange,
  onEmptyChange,
  onSignIn,
}: ConversationPanelProps) {
  const [thread, dispatch] = useReducer(reduceThread, emptyThread);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [stopping, setStopping] = useState(false);
  // Blocks the composer until the stored thread is on screen, so a fast typer
  // cannot start a second conversation before their first one loads.
  const [loading, setLoading] = useState(true);
  // Their chat exists and could not be fetched. Each new try loads again.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const online = useOnline();
  // Set when they send, so the thread jumps down to it.
  const [sends, setSends] = useState(0);
  const [openJob, setOpenJob] = useState<RankedMatch | null>(null);
  // Jobs marked applied while this thread is open, so rows and panel agree.
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());

  // A ref rather than state because runTurn reads it in the same tick it is
  // set: the first turn of a new thread learns the id from the stream itself.
  const conversationIdRef = useRef<string | null>(conversationId);
  // The last thing sent, to send again if it never arrived.
  const lastSentRef = useRef<{ message: string; displayText?: string } | null>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const aliveRef = useRef(true);
  // The turn being answered, so a stop never reaches the one after it. Null
  // when none is.
  const turnRef = useRef<symbol | null>(null);

  // In refs so the load effect below does not run again each time the parent
  // hands down a new function.
  const onChangeRef = useRef(onConversationChange);
  const onEmptyRef = useRef(onEmptyChange);
  useEffect(() => {
    onChangeRef.current = onConversationChange;
    onEmptyRef.current = onEmptyChange;
  }, [onConversationChange, onEmptyChange]);

  const empty = thread.messages.length === 0;
  useEffect(() => {
    if (!loading) onEmptyRef.current?.(empty && !failed);
  }, [empty, loading, failed]);

  // Every write to conversationIdRef goes through here, so the parent is never
  // holding an id the panel has moved on from.
  function setConversationId(id: string | null) {
    conversationIdRef.current = id;
    if (id) rememberHasChat();
    onChangeRef.current?.(id);
  }

  function begin(): symbol {
    const turn = Symbol("turn");
    turnRef.current = turn;
    setStopping(false);
    setBusy(true);
    return turn;
  }

  // They can type once the reply is there, so by the time its stream closes the
  // next turn may be running. Only the turn that began can end itself.
  function end(turn: symbol) {
    if (turnRef.current !== turn) return;
    turnRef.current = null;
    setBusy(false);
  }

  // The reply ends on its own stream, as every reply does. A new thread has no
  // id until its first event, and a turn cannot be stopped before it is stored,
  // so this asks until one of them is.
  async function stop() {
    const turn = turnRef.current;
    if (!turn) return;
    setStopping(true);
    while (aliveRef.current && turnRef.current === turn) {
      const id = conversationIdRef.current;
      try {
        if (id && (await askToStop(id))) return;
      } catch (err) {
        console.error("[chat] could not stop the reply:", err);
      }
      await new Promise((resolve) => setTimeout(resolve, STOP_AGAIN_MS));
    }
  }

  // Wait for a turn that is being answered without us: after a reload, or a
  // dropped connection. Each look updates the words and the step.
  async function follow(id: string) {
    const turn = begin();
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
      end(turn);
    }
  }

  // Load the thread this panel is for. "New chat" and a past chat remount the
  // panel with a new key, so this runs again for them.
  useEffect(() => {
    let cancelled = false;
    aliveRef.current = true;

    (async () => {
      // Whether there is a chat to have lost, if something below fails.
      let exists = hadChat();
      try {
        let openId = conversationId;
        let found: Awaited<ReturnType<typeof fetchThread>> | null = null;
        if (!openId && returnTo) {
          found = await fetchThread(returnTo).catch(() => null);
          if (found) openId = returnTo;
        }

        if (!openId) {
          const listRes = await fetch("/api/conversations");
          if (!listRes.ok) throw new Error(`conversations ${listRes.status}`);
          const { conversations } = (await listRes.json()) as { conversations: { id: string }[] };
          // Archived threads are already left out, so the first is the one they
          // were last in.
          openId = conversations[0]?.id ?? null;
        }
        if (!openId || cancelled) return;
        exists = true;

        const { messages, running } = found ?? (await fetchThread(openId));
        if (cancelled) return;

        setConversationId(openId);
        dispatch({ type: "loaded", messages, running });
        if (running) void follow(openId);
      } catch (err) {
        // They can still type, and the first turn starts a fresh thread.
        console.error("[chat] could not load the stored conversation:", err);
        if (!cancelled && exists) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      aliveRef.current = false;
    };
  }, [conversationId, returnTo, attempt]);

  function reload() {
    setFailed(false);
    setLoading(true);
    setAttempt((n) => n + 1);
  }

  // One agent turn. The server stores both sides as it goes, so when the stream
  // is lost, what happened is read back from the thread.
  async function runTurn(request: { message?: string; displayText?: string; retry?: boolean }) {
    const turn = begin();
    let ended = false;
    try {
      ended = await streamTurn({ conversationId: conversationIdRef.current, ...request }, (event) => {
        // Sent once, on the turn that created the thread. Without it the next
        // message would start another one.
        if (event.type === "conversation") setConversationId(event.conversationId);
        if (event.type === "jobs") track("search_finished", { jobs: event.jobs.length });
        dispatch(event);
        // The turn is stored before its ending is sent, so they can type again.
        if (event.type === "text" || event.type === "error") end(turn);
      });
    } catch (err) {
      console.error("[chat] turn request failed:", err);
    }
    if (!ended) await recover();
    end(turn);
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

  // "Try again": find out how far it got, then ask for only what is missing.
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

  async function say(text: string) {
    setFailed(false);
    onSend?.();
    dispatch({ type: "said", text });
    setSends((n) => n + 1);
    await send(text);
  }

  function handleAction(action: ChatAction) {
    if (action === "attach-resume") return composerRef.current?.attach("resume");
    if (action === "sign-in") return onSignIn();
    void say("Remote only, search again.");
  }

  // The bubble and the narration differ, which is what `displayText` is for:
  // they see the file's name, the model is told what was read from it. Both are
  // stored, so a reload shows the file again and not the note to the model.
  async function handleAttach(file: File, attachKind: AttachKind) {
    setFailed(false);
    onSend?.();
    const bubble = `${FILE_MARK}${file.name}`;
    dispatch({ type: "said", text: bubble });
    setSends((n) => n + 1);
    const refuse = (text: string, signIn = false) => {
      track("upload_refused");
      dispatch({ type: "upload-failed", text, signIn });
    };
    // Checked here as well: the server never sees a body this size.
    if (file.size > MAX_UPLOAD_BYTES) return refuse(uploadProblem("too-big"));
    setBusy(true);
    setReading(true);

    const form = new FormData();
    form.set(attachKind, file);

    let parsed: Parameters<typeof uploadNarration>[1];
    try {
      const res = await fetch("/api/profile", { method: "POST", body: form });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBusy(false);
        return refuse(uploadProblem(res.status, json.error), res.status === 429 && guest);
      }
      parsed = json;
      track("resume_attached");
    } catch (err) {
      console.error("[chat] upload failed:", err);
      setBusy(false);
      return refuse("The upload didn't get through. Check your connection and try again.");
    } finally {
      setReading(false);
    }
    await send(uploadNarration(attachKind === "linkedin" ? "linkedin pdf" : "resume", parsed), bubble);
  }

  const applied = (job: RankedMatch) => !!job.applied || marked.has(job.jobId);
  const aside = openJob ? "chat-aside" : "";

  return (
    <>
      {notice && <ArrivalLine {...notice} onAttach={() => composerRef.current?.attach("resume")} />}
      {!online && (
        <div className="chat-col chat-col-box relative z-10 shrink-0 pb-3.5 max-md:px-3 md:pb-[22px]">
          <section role="status" className="rise rounded-[18px] border border-bone/16 bg-panel px-[18px] py-3">
            <p className="text-base leading-snug font-medium">You&apos;re offline</p>
            <p className="mt-0.5 text-base leading-snug text-pretty text-dim">
              You can still read this chat. What you type stays here until you&apos;re back.
            </p>
          </section>
        </div>
      )}
      {/* Out of the way once they are talking. */}
      {sends === 0 && !busy && !loading && !failed && <SinceLastVisit onSearch={() => say("Search for new roles for me again.")} />}
      <div className={`chat-col flex min-h-0 flex-1 flex-col ${aside}`}>
        <ChatThread
          thread={thread}
          busy={busy}
          reading={reading}
          loading={loading}
          failed={failed ? { onRetry: reload, onNew: () => setFailed(false) } : null}
          sends={sends}
          openId={openJob?.jobId ?? null}
          applied={applied}
          onOpenJob={(job) => {
            track("job_opened");
            setOpenJob(job);
          }}
          onRetry={tryAgain}
          onAction={handleAction}
          onAttach={(kind) => composerRef.current?.attach(kind)}
          onStarter={say}
        />
      </div>
      <div className={`chat-col chat-col-box relative shrink-0 pt-1.5 pb-4 max-md:px-3 md:pt-2.5 md:pb-7 ${aside}`}>
        <Composer
          ref={composerRef}
          disabled={busy || loading}
          offline={!online}
          onSubmit={say}
          onAttach={handleAttach}
          onStop={busy && !reading ? stop : undefined}
          stopping={stopping}
        />
      </div>
      {openJob && (
        <JobPanel
          // A new panel for each job, so nothing carries over from the last.
          key={openJob.jobId}
          job={openJob}
          applied={applied(openJob)}
          onApplied={(id) => setMarked((set) => new Set(set).add(id))}
          onClose={() => setOpenJob(null)}
        />
      )}
    </>
  );
}
