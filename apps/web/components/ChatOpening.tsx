"use client";

// Shown at /chat while its code and then its messages load. A second line says
// so when it is slow.

import { useEffect, useState } from "react";
import { Rings } from "@/components/Rings";

const SLOW_MS = 6_000;

export default function ChatOpening() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div role="status" className="flex items-center gap-[18px]">
      <Rings />
      <div>
        <p className="text-base leading-snug font-medium md:text-lg">Opening your chat</p>
        {slow && <p className="rise mt-0.5 text-base text-dim">This is taking longer than usual. Still trying.</p>}
      </div>
    </div>
  );
}
