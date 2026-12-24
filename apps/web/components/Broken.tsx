// The drawn error page: three claws across it, and two ways on. BrokenScreen
// fetches it when there is an error.

import { button } from "@/components/buttons";
import PlainPage from "@/components/PlainPage";
import { CONTACT_EMAIL } from "@/lib/site";

const CLAWS = [
  "M8 6L9.7 7.4L11.5 8.9L13.3 10.4L15.1 12L16.9 13.8L18.8 15.5L20.6 17.4L22.5 19.3L24.4 21.3L26.4 23.4L28.3 25.5L30.2 27.7L32.2 30L34.1 32.3L36 34.8L37.9 37.3L39.8 39.8L41.6 42.5L43.4 45.2L45.2 48L47 50.9L48.7 53.8L50.3 56.8L51.9 59.9L53.4 63.1L54.9 66.3L56.3 69.6L57.6 73L58.9 76.5L60 80L60 80L59.1 76.4L58 72.9L56.9 69.4L55.7 66L54.4 62.6L53.1 59.4L51.6 56.2L50.1 53L48.6 50L46.9 47L45.2 44.1L43.5 41.2L41.7 38.5L39.9 35.8L38 33.2L36.1 30.7L34.2 28.3L32.2 26L30.2 23.8L28.2 21.7L26.1 19.6L24.1 17.7L22 15.9L20 14.2L17.9 12.6L15.9 11L13.9 9.6L11.9 8.3L9.9 7.1L8 6Z",
  "M26 0L28 1.9L30.1 3.9L32.1 5.9L34.1 8.1L36.2 10.3L38.2 12.6L40.2 15L42.3 17.4L44.3 19.9L46.4 22.5L48.4 25.2L50.4 27.9L52.5 30.7L54.5 33.6L56.5 36.6L58.4 39.7L60.3 42.9L62.2 46.1L64 49.4L65.8 52.9L67.5 56.4L69.2 60L70.8 63.7L72.4 67.4L73.9 71.3L75.3 75.3L76.6 79.3L77.8 83.5L79 87.7L80 92L80 92L79.3 87.6L78.6 83.3L77.7 79L76.7 74.8L75.6 70.7L74.5 66.7L73.2 62.8L71.8 58.9L70.4 55.1L68.9 51.4L67.3 47.8L65.6 44.3L63.8 40.9L62 37.6L60.1 34.4L58.1 31.3L56.1 28.2L54 25.3L51.8 22.5L49.7 19.8L47.4 17.3L45.1 14.9L42.8 12.6L40.4 10.4L38 8.4L35.6 6.4L33.2 4.6L30.8 3L28.4 1.4L26 0Z",
  "M52 2L53.7 3.6L55.4 5.2L57 6.9L58.7 8.6L60.4 10.4L62 12.3L63.6 14.2L65.3 16.1L66.9 18.1L68.5 20.2L70.1 22.3L71.7 24.4L73.3 26.6L74.8 28.9L76.4 31.2L77.9 33.6L79.3 36.1L80.7 38.6L82.1 41.1L83.5 43.8L84.8 46.5L86 49.3L87.2 52.1L88.4 55L89.5 58L90.5 61.1L91.5 64.2L92.4 67.4L93.2 70.7L94 74L94 74L93.5 70.6L92.9 67.3L92.2 64L91.5 60.8L90.6 57.7L89.7 54.6L88.7 51.6L87.7 48.6L86.6 45.7L85.4 42.9L84.2 40.1L82.9 37.4L81.5 34.8L80.1 32.3L78.7 29.8L77.1 27.4L75.6 25L74 22.8L72.3 20.6L70.6 18.5L68.9 16.5L67.1 14.5L65.3 12.7L63.4 10.9L61.5 9.2L59.7 7.6L57.8 6.1L55.8 4.7L53.9 3.3L52 2Z",
];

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
