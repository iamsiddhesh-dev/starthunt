import type { Metadata } from "next";
import { button } from "@/components/buttons";
import PlainPage from "@/components/PlainPage";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <PlainPage
      art={
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/face.svg" alt="" className="stare h-full max-h-[300px] w-[300px] object-contain md:max-h-none md:w-full" />
      }
    >
      <h1 className="font-hunt text-[34px] leading-[1.08] font-extrabold tracking-tight text-balance md:text-5xl">
        Nothing to hunt here
      </h1>
      <p className="text-base leading-relaxed text-pretty text-dim">This page doesn&apos;t exist, or the link is old.</p>
      <div className="mt-2 flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <a href="/chat" className={`${button.main} min-h-[52px] px-6 max-md:w-full`}>
          Open the chat
        </a>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className={`${button.quiet} min-h-[52px] px-6 max-md:w-full`}>
          Go to the start
        </a>
      </div>
    </PlainPage>
  );
}
