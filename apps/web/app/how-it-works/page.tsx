import type { Metadata } from "next";
import { preload } from "react-dom";
import HowItWorks from "@/components/how/HowItWorks";
import { TIGER } from "@/components/how/art";

export const metadata: Metadata = {
  title: "How it works",
  description: "From your resume to a drafted message in four steps, with real screens.",
  alternates: { canonical: "/how-it-works" },
};

export default function HowItWorksPage() {
  // The leap starts as the page does, so its picture is asked for first.
  preload(TIGER, { as: "image", fetchPriority: "high" });
  return <HowItWorks />;
}
