"use client";

// Who is signed in, and the two ways in and the way out. One fetch, shared by
// the sidebar, the account panel and the chat.

import { useCallback, useEffect, useState } from "react";
import { beginGoogle, hasPendingRetry, isSigningIn, setSigningIn } from "@/lib/account/googleSignIn";
import { forgetHasChat } from "@/components/chat/api";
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
  // Seeded from sessionStorage and the retry: on the page load right after a
  // redirect to Google, the buttons must read as busy from the first paint, and
  // the retry may not have got as far as saying so there.
  const [busy, setBusy] = useState(() => isSigningIn() || hasPendingRetry());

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

  // Back from Google by the browser's own button can bring the page back as it
  // was left, still waiting.
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setSigningIn(false);
      setBusy(false);
    };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, []);

  // One button, and both ways keep what the visitor has done so far. "link"
  // upgrades this anonymous session in place; "signin" opens the existing account
  // and merges this session into it (lib/account/merge.ts). False when the
  // browser never left for Google.
  const returning = account?.hasSignedInBefore;
  const signIn = useCallback(async () => {
    setBusy(true);
    track("sign_in_clicked");
    let failure: unknown;
    try {
      failure = await beginGoogle(returning ? "signin" : "link");
    } catch (err) {
      failure = err;
    }
    if (!failure) return true;
    setSigningIn(false);
    setBusy(false);
    console.error("[account] google sign-in failed:", failure);
    return false;
  }, [returning]);

  // Through the server, which is what can say that nothing happened. The
  // browser's own sign-out drops the session even when it reports an error.
  const signOut = useCallback(async () => {
    const res = await fetch("/api/account/sign-out", { method: "POST", credentials: "same-origin" }).catch(() => null);
    if (!res?.ok) return false;
    forgetHasChat();
    // Every route resolves identity on the server, so the whole page is stale.
    window.location.assign("/chat?signed_out=1");
    return true;
  }, []);

  return { account, busy, signIn, signOut };
}
