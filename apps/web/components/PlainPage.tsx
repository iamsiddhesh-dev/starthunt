// A page with nothing on it but a drawing, a few words and the grass: the 404 and
// the error page. No chat code. The error page is part of every page's first
// load, so this uses plain links and no libraries: a full load is what a broken
// page needs anyway.

import { Wordmark } from "@/components/Wordmark";

export default function PlainPage({ art, children }: { art: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-ink text-base leading-normal text-bone md:min-h-[560px]">
      <picture className="grass-wind pointer-events-none absolute bottom-0 left-0 block h-[120px] w-full opacity-80 md:h-[190px]">
        <source media="(max-width: 767.98px)" srcSet="/chat/edge-phone.svg" />
        <img src="/chat/edge-desktop.svg" alt="" className="h-full w-full object-cover object-bottom" />
      </picture>
      <header className="relative flex h-[60px] shrink-0 items-center px-5 md:h-[76px] md:px-12">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" aria-label="startHunt, start page" className="flex min-h-11 items-center">
          <Wordmark className="text-lg md:text-xl" />
        </a>
      </header>
      <main className="relative flex min-h-0 flex-1 flex-col justify-end px-5 pb-[132px] md:justify-center md:pr-12 md:pb-[120px] md:pl-[10vw]">
        {/* Above the words on a phone, beside them on a wide screen. */}
        <div className="flex min-h-0 flex-1 items-center justify-center pt-4 pb-6 md:absolute md:top-1/2 md:right-[7vw] md:h-[min(33vw,66vh)] md:w-[min(33vw,66vh)] md:flex-none md:-translate-y-1/2 md:p-0">
          {art}
        </div>
        <div className="flex max-w-[520px] flex-col gap-4 md:gap-5">{children}</div>
      </main>
    </div>
  );
}
