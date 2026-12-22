/** The dots, and what a search is doing when one is running. */
export default function TypingIndicator({ step }: { step?: string | null }) {
  return (
    <div className="flex justify-start px-3">
      <div
        role="status"
        className="flex items-center gap-2 rounded-[18px] rounded-bl-[4px] bg-[var(--chat-agent-bg,#3f3f46)] px-4 py-3"
      >
        <span className="flex items-center gap-1" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-300 motion-reduce:animate-none"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </span>
        {step ? <span className="text-[13px] text-zinc-300">{step}</span> : <span className="sr-only">typing</span>}
      </div>
    </div>
  );
}
