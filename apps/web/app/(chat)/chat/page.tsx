import type { Metadata } from "next";
import HuntExperience from "@/components/hunt/HuntExperience";
import { CHAT_NAME } from "@/lib/site";

export const metadata: Metadata = {
  title: CHAT_NAME,
  alternates: { canonical: "/chat" },
  // Each person's chat is their own: nothing here for a search result.
  robots: { index: false },
};

export default function ChatPage() {
  return <HuntExperience />;
}
