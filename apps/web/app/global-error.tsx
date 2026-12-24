"use client";

// For an error in the root layout itself, which this replaces, so it brings its
// own page and styles. The brand's fonts may be missing here.

import BrokenScreen from "@/components/BrokenScreen";
import "./globals.css";

export default function GlobalError({ error, unstable_retry }: { error: Error; unstable_retry: () => void }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        <title>Not found · startHunt</title>
        <BrokenScreen error={error} retry={unstable_retry} />
      </body>
    </html>
  );
}
