// Shown in place of a chat that exists and could not be fetched.

import { RotateCcw } from "lucide-react";
import { button, SMALL_ICON } from "@/components/buttons";

export default function LoadFailed({ onRetry, onNew }: { onRetry: () => void; onNew: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-start justify-center gap-3.5 pb-16 md:pb-20">
      <div role="alert" className="flex flex-col gap-3.5">
        <h1 className="font-hunt text-[28px] leading-tight font-bold text-balance">I couldn&apos;t load your chat</h1>
        <p className="max-w-[44ch] text-base leading-relaxed text-pretty text-dim">
          Your messages are saved. Check your connection, then try again.
        </p>
      </div>
      <div className="mt-2 flex flex-col gap-2 max-md:self-stretch md:flex-row md:items-center md:gap-3">
        <button type="button" onClick={onRetry} className={`${button.main} min-h-[52px] px-6`}>
          <RotateCcw {...SMALL_ICON} />
          Try again
        </button>
        <button type="button" onClick={onNew} className={button.quiet}>
          Start a new chat
        </button>
      </div>
    </div>
  );
}
