"use client";

// The typing box. It grows to about five lines and then scrolls, and it holds
// the way to attach a file. Never disabled by anything but a reply in flight,
// and then the send button stops that reply: the conversation has no last step.

import { MAX_MESSAGE_CHARS } from "@starthunt/core/chat-events";
import { ArrowUp, Paperclip, Square } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { AttachKind } from "./types";
import { button, ICON, SMALL_ICON } from "./ui";

export interface ComposerHandle {
  /** Open the file picker. Call it from a click. */
  attach: (kind: AttachKind) => void;
}

const ACCEPT: Record<AttachKind, string> = {
  resume: ".pdf,.docx,.txt,application/pdf,text/plain",
  linkedin: ".pdf,application/pdf",
};

const KINDS: { kind: AttachKind; label: string }[] = [
  { kind: "resume", label: "Resume" },
  { kind: "linkedin", label: "LinkedIn PDF" },
];

const round = "flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] transition";

// About five lines of text.
const TALLEST_PX = 132;

export default function Composer({
  ref,
  disabled,
  offline = false,
  onSubmit,
  onAttach,
  onStop,
  stopping = false,
}: {
  ref?: Ref<ComposerHandle>;
  disabled: boolean;
  /** Nothing can be sent, and what they have typed stays in the box. */
  offline?: boolean;
  onSubmit: (value: string) => void;
  onAttach: (file: File, kind: AttachKind) => void;
  /** Given while a reply is being written. */
  onStop?: () => void;
  /** Asked to stop, and not stopped yet. */
  stopping?: boolean;
}) {
  const [value, setValue] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  // The picker is opened in the same click, so what it accepts is set on the
  // input itself rather than through a render.
  const kindRef = useRef<AttachKind>("resume");

  const attach = (kind: AttachKind) => {
    const input = fileRef.current;
    if (!input) return;
    kindRef.current = kind;
    input.accept = ACCEPT[kind];
    setMenuOpen(false);
    input.click();
  };

  useImperativeHandle(ref, () => ({ attach }));

  // Height is reset before measuring, or the box could never shrink back.
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, TALLEST_PX)}px`;
  }, [value]);

  const over = value.trim().length - MAX_MESSAGE_CHARS;
  const ready = !disabled && !offline && !!value.trim() && over <= 0;
  const send = () => {
    if (!ready) return;
    onSubmit(value.trim());
    setValue("");
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      // The whole bar brightens while they type, in place of a box around the text.
      className="relative flex w-full items-end gap-1 rounded-[20px] border border-bone/22 bg-panel p-[7px] transition-colors has-[textarea:focus]:border-bone/50"
    >
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT.resume}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onAttach(file, kindRef.current);
          // So picking the same file again still fires.
          e.target.value = "";
        }}
      />
      {over > 0 && (
        <p role="status" className="absolute bottom-full left-0 mb-2 px-1.5 text-sm text-alert">
          Too long by {over.toLocaleString("en-US")} characters.
        </p>
      )}
      {menuOpen && (
        <>
          <button
            type="button"
            aria-label="Close the attach menu"
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => setMenuOpen(false)}
          />
          <div
            onKeyDown={(e) => e.key === "Escape" && setMenuOpen(false)}
            className="pop absolute bottom-full left-0 z-20 mb-2 w-52 rounded-2xl border border-bone/18 bg-panel p-1.5"
          >
            {KINDS.map(({ kind, label }) => (
              <button
                key={kind}
                type="button"
                autoFocus={kind === "resume"}
                className="flex min-h-11 w-full items-center rounded-xl px-3 text-left text-base hover:bg-raise"
                onClick={() => attach(kind)}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      <button
        type="button"
        disabled={disabled || offline}
        onClick={() => setMenuOpen((v) => !v)}
        aria-label="Attach resume or LinkedIn PDF"
        aria-expanded={menuOpen}
        className={button.icon}
      >
        <Paperclip {...ICON} />
      </button>
      <label htmlFor="message" className="sr-only">
        Message
      </label>
      <textarea
        id="message"
        ref={textRef}
        rows={1}
        value={value}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
        placeholder="Type a message"
        className="no-bar min-h-11 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-[11px] text-base leading-[22px] wrap-anywhere text-bone outline-none placeholder:text-faint disabled:opacity-50"
      />
      {onStop ? (
        <button
          key="stop"
          type="button"
          disabled={stopping || offline}
          aria-label={stopping ? "Stopping" : "Stop"}
          // It takes the place of Send, so the second click of a double click
          // on Send lands here.
          onClick={(e) => e.detail < 2 && onStop()}
          className={`${round} ${stopping || offline ? "bg-raise text-faint" : "bg-bone text-ink active:scale-[.97]"}`}
        >
          <Square {...SMALL_ICON} fill="currentColor" />
        </button>
      ) : (
        <button
          key="send"
          type="submit"
          disabled={!ready}
          aria-label="Send"
          className={`${round} ${ready ? "bg-bone text-ink active:scale-[.97]" : "bg-raise text-faint"}`}
        >
          <ArrowUp {...ICON} />
        </button>
      )}
    </form>
  );
}
