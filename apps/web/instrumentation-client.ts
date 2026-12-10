// Browser error reporting, loaded after the page.
//
// Imported up front, the Sentry SDK added about 59 KB gzipped to the first load
// of the home page (`pnpm --filter web measure:bundle`). So only two listeners
// run early: they keep any error thrown before the SDK arrives.

if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  const earlier: unknown[] = [];
  const onError = (e: ErrorEvent) => earlier.push(e.error ?? e.message);
  const onRejection = (e: PromiseRejectionEvent) => earlier.push(e.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  const load = async () => {
    const { startSentry } = await import("@/lib/sentry-client");
    // From here the SDK's own handlers take over.
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    startSentry(earlier);
  };

  if (document.readyState === "complete") void load();
  else window.addEventListener("load", () => void load(), { once: true });
}
