import type { Metadata } from "next";
import HuntExperience from "@/components/hunt/HuntExperience";

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default function HomePage() {
  return <HuntExperience />;
}
