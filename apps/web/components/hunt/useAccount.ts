"use client";

// Who is signed in, and the two ways in and the way out. One fetch, shared by
// the sidebar, the account panel and the chat.

import { useCallback, useEffect, useState } from "react";
import { beginGoogle, hasPendingRetry, isSigningIn, setSigningIn } from "@/lib/account/googleSignIn";
import { track } from "@/lib/events";

export interface Account {
  authConfigured: boolean;
  signedIn: boolean;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  // See GOOGLE_LINKED_COOKIE in app/auth/callback/route.ts. True once this
  // browser has ever completed a Google sign-in, survives sign-out.
  hasSignedInBefore: boolean;
}

export function useAccount() {
  const [account, setAccount] = useState<Account | null>(null);
  // Seeded from sessionStorage: on the page load right after a redirect to
  // Google, the buttons must read as busy from the first paint.
  const [busy, setBusy] = useState(() => isSigningIn());

  useEffect(() => {
    let cancelled = false;
    fetch("/api/account", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Account | null) => {
        if (cancelled || !data) return;
        setAccount(data);
        // Stays busy if another redirect is about to happen (GoogleAuthRetry).
        if (!hasPendingRetry()) {
          setSigningIn(false);
          setBusy(false);
        }
      })
      .catch(() => {
        // A failed account fetch must never take the chat down with it.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Both keep what the visitor has done so far. "link" upgrades this anonymous
  // session in place; "signin" opens the existing account and merges this
  // session into it (lib/account/merge.ts).
  const signIn = useCallback(
    async (mode?: "link" | "signin") => {
      setBusy(true);
      track("sign_in_clicked");
      const failure = await beginGoogle(mode ?? (account?.hasSignedInBefore ? "signin" : "link"));
      if (failure) {
        setBusy(false);
        console.error("[account] google sign-in failed:", failure);
      }
    },
    [account?.hasSignedInBefore],
  );

  const signOut = useCallback(async () => {
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    if (!supabase) return;
    setBusy(true);
    await supabase.auth.signOut();
    // Every route resolves identity on the server, so the whole page is stale.
    window.location.reload();
  }, []);

  return { account, busy, signIn, signOut };
}
