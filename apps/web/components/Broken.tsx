// The drawn error page: three claws across it, and two ways on. BrokenScreen
// fetches it when there is an error.

import { button } from "@/components/buttons";
import { CLAWS } from "@/components/claws";
import PlainPage from "@/components/PlainPage";
import { CONTACT_EMAIL } from "@/lib/site";

// Two icons drawn here: the icon library would be loaded by every page.
function Icon({ d }: { d: string }) {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export default function Broken({ retry }: { retry: () => void }) {
  return (
    <PlainPage
      art={
        <svg aria-hidden viewBox="0 0 100 100" className="torn h-full max-h-[300px] w-[300px] overflow-visible md:h-full md:max-h-none md:w-full">
          {CLAWS.map((d, i) => (
            <path key={d} d={d} fill="var(--color-seal)" style={{ animationDelay: `${i * 0.12}s` }} />
          ))}
        </svg>
      }
    >
      <meta name="robots" content="noindex" />
      <h1 className="font-hunt text-[34px] leading-[1.08] font-extrabold tracking-tight text-balance md:text-5xl">
        Something broke on my side
      </h1>
      <p className="text-base leading-relaxed text-pretty text-dim">
        Your chats are saved. Try again, and if it keeps happening, write to me and say what you were doing.
      </p>
      <div className="mt-2 flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <button type="button" onClick={retry} className={`${button.main} min-h-[52px] px-6 max-md:w-full`}>
          <Icon d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" />
          Try again
        </button>
        <a href={`mailto:${CONTACT_EMAIL}`} className={`${button.quiet} min-h-[52px] px-6 max-md:w-full`}>
          <Icon d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 7l9 6 9-6" />
          Write to me
        </a>
      </div>
    </PlainPage>
  );
}
