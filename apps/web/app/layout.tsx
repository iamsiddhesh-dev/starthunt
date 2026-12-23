import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { bespokeSlab, ranade, slabDigits } from "@/lib/fonts";
import GoogleAuthRetry from "@/components/hunt/GoogleAuthRetry";
import "./globals.css";

export const metadata: Metadata = {
  title: "startHunt",
  description: "Your hiring-consultant agent for early-stage startup roles.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${ranade.variable} ${bespokeSlab.variable} ${slabDigits.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* Must be mounted regardless of which screen is showing — see the
            component's own comment for why this cannot live inside
            account panel. */}
        <GoogleAuthRetry />
        {children}
        {/* Page-view tracking only — collects no PII, sends nothing about a
            user's chat, resume or search. Vercel's own middleware endpoint
            handles the beacon; no env var or project id needed here. */}
        <Analytics />
      </body>
    </html>
  );
}
