"use client";

import BrokenScreen from "@/components/BrokenScreen";

export default function ErrorPage({ error, unstable_retry }: { error: Error; unstable_retry: () => void }) {
  return <BrokenScreen error={error} retry={unstable_retry} />;
}
