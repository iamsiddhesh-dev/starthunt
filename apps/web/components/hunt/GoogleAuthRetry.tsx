"use client";

// Mounted once at the app root (see app/layout.tsx) rather than living inside
// the account panel, deliberately.
//
// The account panel only exists once the chat is open, but Google's redirect
// back after an identity-already-exists conflict used to land on the hero
// screen, where it is not mounted at all. An effect placed inside
// it never ran. Confirmed live during the Phase A follow-up fix: the
// `auth_error=identity_already_exists` param sat in the URL, unconsumed, for
// 9+ seconds — until manually reopening the chat panel effectively retried it
// by hand, on the next click. That reopen-and-reclick IS the "2-3 attempts"
// that got reported; it was never the fallback logic itself misfiring, it was
// nothing being mounted to run it.
//
// Renders nothing. Its only job is to exist somewhere that is ALWAYS mounted.

import { useEffect } from "react";
import { beginGoogle, retryAsked, startRetry } from "@/lib/account/googleSignIn";

export default function GoogleAuthRetry() {
  useEffect(() => {
    if (!retryAsked()) return;
    startRetry();

    // Strip the param first, or a back-navigation re-triggers the whole
    // redirect.
    const params = new URLSearchParams(window.location.search);
    params.delete("auth_error");
    const query = params.toString();
    // The state is the router's: without it, Back to this entry reloads.
    window.history.replaceState(window.history.state, "", window.location.pathname + (query ? `?${query}` : ""));

    // Retrying as a plain sign-in lands the user in the account they already
    // had, and the merge cookie set before the first attempt is still in the
    // jar, so app/auth/callback folds this device's anonymous work into it.
    const failed = () => window.location.assign("/chat?auth_error=retry_failed");
    beginGoogle("signin").then((failure) => failure && failed(), failed);
  }, []);

  return null;
}
