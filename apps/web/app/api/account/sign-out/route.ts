// Signing out of this browser. Here and not in the browser so that the page can
// tell the truth: a request that never arrives has changed nothing, and one that
// answers has removed the session.

import { cookies } from "next/headers";
import { reportError } from "@/lib/report";
import { createClient } from "@/lib/supabase/server";

export async function POST() {
  const supabase = await createClient();
  try {
    // "local": their phone stays signed in when they sign out on a laptop.
    const failed = (await supabase?.auth.signOut({ scope: "local" }))?.error;
    if (failed) throw failed;
  } catch (err) {
    // The cookies still go below, which is what signs this browser out.
    console.error("[account] sign-out did not reach the auth server:", err);
    reportError(err, "sign-out");
  }

  const store = await cookies();
  for (const cookie of store.getAll()) {
    if (cookie.name.startsWith("sb-")) store.delete(cookie.name);
  }
  return Response.json({ ok: true });
}
