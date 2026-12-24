// The frame both confirmations share: a card in the middle over a veil.

import type { ReactNode } from "react";

export default function Dialog({
  title,
  onClose,
  locked,
  children,
}: {
  title: string;
  onClose: () => void;
  /** While the request is in flight it cannot be dismissed. */
  locked: boolean;
  children: ReactNode;
}) {
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="dialog-title" className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Cancel"
        disabled={locked}
        onClick={onClose}
        className="veil absolute inset-0 bg-ink/78"
      />
      <section className="pop relative flex w-full max-w-[440px] flex-col gap-3.5 rounded-[26px] border border-bone/20 bg-panel px-[22px] pt-6 pb-[18px] md:px-[30px] md:pt-[30px] md:pb-6">
        <h2 id="dialog-title" className="font-hunt text-2xl leading-tight font-bold">
          {title}
        </h2>
        {children}
      </section>
    </div>
  );
}
