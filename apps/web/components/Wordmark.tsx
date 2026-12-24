// The clawed seal and the name. On its own, so the first screen can show it
// without loading the chat's shared parts.

/** Drawn with two cuts for small sizes. Decoration: the word beside it says the
 *  name. */
export function Seal({ className }: { className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/seal.svg" alt="" aria-hidden width={24} height={24} className={`shrink-0 ${className}`} />;
}

/** The seal and the name, sized by the text size given. */
export function Wordmark({ className = "text-xl" }: { className?: string }) {
  return (
    <span className={`flex items-center gap-[.45em] ${className}`}>
      <Seal className="h-[1.2em] w-[1.2em]" />
      <span className="font-hunt font-bold">startHunt</span>
    </span>
  );
}
