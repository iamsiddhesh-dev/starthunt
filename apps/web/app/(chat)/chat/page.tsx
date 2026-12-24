import type { Metadata } from "next";
import HuntExperience from "@/components/hunt/HuntExperience";

export const metadata: Metadata = {
  title: "Chat",
  alternates: { canonical: "/chat" },
  // Each person's chat is their own: nothing here for a search result.
  robots: { index: false },
};

export default function ChatPage() {
  return <HuntExperience />;
}
