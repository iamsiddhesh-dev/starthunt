import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { bespokeSlab, ranade, slabDigits } from "@/lib/fonts";
import GoogleAuthRetry from "@/components/hunt/GoogleAuthRetry";
import { SITE_DESCRIPTION, SITE_TITLE, SITE_URL, TITLE_TEMPLATE } from "@/lib/site";
import "./globals.css";

// A page adds its own title and canonical address. The picture for shared links
// is app/opengraph-image.jpg.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: TITLE_TEMPLATE },
  description: SITE_DESCRIPTION,
  openGraph: { siteName: "startHunt", type: "website", locale: "en" },
  twitter: { card: "summary_large_image" },
  // Proves to Google that the site is ours. It is checked again now and then, so
  // it stays.
  verification: { google: "WchFEF_bEjcUOW90vuRdxWhuBH_lO6a-VfX6qxVJJBI" },
};

export const viewport: Viewport = { themeColor: "#07070a", colorScheme: "dark" };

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
