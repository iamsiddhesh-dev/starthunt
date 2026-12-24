"use client";

// What every page carries for when it breaks. The drawn error page comes only
// when there is an error, and if even that cannot be fetched, plain words and a
// way to try again are already here.

import { useEffect, useState, type ComponentType } from "react";

const TITLE = "Not found · startHunt";

type Page = ComponentType<{ retry: () => void }>;

export default function BrokenScreen({ error, retry }: { error: Error; retry: () => void }) {
  const [page, setPage] = useState<{ Drawn: Page } | "plain" | null>(null);

  useEffect(() => {
    // The browser's own report, which the error reporting already listens for.
    window.reportError(error);
    // The broken page's own title can be written after this, so it is held.
    const hold = () => {
      if (document.title !== TITLE) document.title = TITLE;
    };
    hold();
    const head = new MutationObserver(hold);
    head.observe(document.head, { subtree: true, childList: true, characterData: true });
    import("./Broken").then(
      (mod) => setPage({ Drawn: mod.default }),
      () => setPage("plain"),
    );
    return () => head.disconnect();
  }, [error]);

  if (page === null) return <div className="h-dvh w-full bg-ink" />;
  if (page !== "plain") return <page.Drawn retry={retry} />;
  return (
    <div role="alert" className="flex h-dvh w-full flex-col items-start justify-center gap-4 bg-ink px-6 text-bone">
      <h1 className="font-hunt text-3xl font-bold">Something broke on my side</h1>
      <button type="button" onClick={retry} className="min-h-12 rounded-xl border border-bone/28 px-5">
        Try again
      </button>
    </div>
  );
}
