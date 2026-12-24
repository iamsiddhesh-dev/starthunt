// The privacy and terms pages: the same frame, with a list of their parts beside
// them on a wide screen. Server rendered, with no script of its own.

import { button } from "@/components/buttons";
import { Wordmark } from "@/components/Wordmark";
import type { Block, LegalDoc } from "@/lib/legal";
import { CONTACT_EMAIL, PAGES, SOURCE_URL } from "@/lib/site";

const WRAP = "mx-auto w-full max-md:px-5 md:w-[calc(100%-160px)] md:max-w-[1080px]";
const LINK = "underline underline-offset-4 hover:text-white";
const idOf = (title: string) => title.toLowerCase().replace(/[^a-z]+/g, "-");

function text(value: string) {
  return value.split(/(\{email\}|\{privacy\})/).map((part, i) => {
    if (part === "{email}") {
      return (
        <a key={i} href={`mailto:${CONTACT_EMAIL}`} className={`${LINK} wrap-anywhere`}>
          {CONTACT_EMAIL}
        </a>
      );
    }
    if (part === "{privacy}") {
      return (
        <a key={i} href="/privacy" className={LINK}>
          privacy page
        </a>
      );
    }
    return part;
  });
}

function Part({ block }: { block: Block }) {
  if (typeof block === "string") return <p className="leading-[1.65]">{text(block)}</p>;
  if ("ul" in block) {
    return (
      <ul className="flex list-disc flex-col gap-2 pl-5">
        {block.ul.map((item) => (
          <li key={item} className="pl-1 leading-relaxed">
            {text(item)}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <dl>
      {block.dl.map(([name, value]) => (
        <div key={name} className="border-bone/13 py-3.5 not-first:border-t md:grid md:grid-cols-[180px_1fr] md:gap-6">
          <dt className="leading-relaxed font-medium">{name}</dt>
          <dd className="leading-relaxed text-dim">{text(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function PageLinks({ current, more }: { current: string; more?: boolean }) {
  const links = more
    ? [...PAGES, { href: SOURCE_URL, name: "Source code" }, { href: `mailto:${CONTACT_EMAIL}`, name: "Contact" }]
    : PAGES;
  return links.map(({ href, name }) => (
    <a
      key={name}
      href={href}
      aria-current={name === current ? "page" : undefined}
      className={`flex min-h-11 items-center ${name === current ? "text-bone" : "text-dim hover:text-white"}`}
    >
      {name}
    </a>
  ));
}

export default function LegalPage({ doc }: { doc: LegalDoc }) {
  return (
    <div className="relative min-h-dvh w-full overflow-x-clip bg-ink text-base leading-normal text-bone">
      <header className={`${WRAP} flex h-[60px] items-center justify-between gap-6 md:h-[88px]`}>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" aria-label="startHunt, start page" className="flex min-h-11 items-center">
          <Wordmark className="text-lg md:text-xl" />
        </a>
        <nav aria-label="Main" className="hidden flex-1 gap-7 pl-12 md:flex">
          <PageLinks current={doc.title} />
        </nav>
        <a href="/chat" className={button.outline}>
          Open the chat
        </a>
      </header>

      <main className={`${WRAP} pt-7 pb-14 md:grid md:grid-cols-[240px_minmax(0,680px)] md:gap-24 md:pt-14 md:pb-[88px]`}>
        <nav aria-label="On this page" className="sticky top-8 hidden flex-col self-start md:flex">
          {doc.sections.map(([title]) => (
            <a key={title} href={`#${idOf(title)}`} className="flex min-h-11 items-center text-dim hover:text-white">
              {title}
            </a>
          ))}
        </nav>
        <article className="flex min-w-0 flex-col gap-11 md:gap-14">
          <header className="flex flex-col gap-3.5">
            <h1 className="font-hunt text-[34px] leading-[1.08] font-extrabold tracking-tight md:text-5xl">{doc.title}</h1>
            <p className="text-sm text-faint">Last changed on {doc.date}</p>
            <p className="leading-[1.65] md:text-lg">{doc.lead}</p>
            {doc.points.length > 0 && (
              <ul className="mt-1.5 flex list-disc flex-col gap-2 rounded-[18px] border border-bone/13 bg-panel py-[18px] pr-[22px] pl-10">
                {doc.points.map((point) => (
                  <li key={point} className="leading-relaxed">
                    {point}
                  </li>
                ))}
              </ul>
            )}
          </header>
          {doc.sections.map(([title, blocks]) => (
            <section key={title} id={idOf(title)} className="flex scroll-mt-8 flex-col gap-3">
              <h2 className="font-hunt text-2xl leading-tight font-bold">{title}</h2>
              {blocks.map((block, i) => (
                <Part key={i} block={block} />
              ))}
            </section>
          ))}
        </article>
      </main>

      <footer className={`${WRAP} relative z-10 flex flex-wrap gap-x-5 pb-[140px] md:gap-x-7 md:pb-[190px]`}>
        <PageLinks current={doc.title} more />
      </footer>
      <picture className="grass-wind pointer-events-none absolute bottom-0 left-0 block h-[120px] w-full opacity-80 md:h-[180px]">
        <source media="(max-width: 767.98px)" srcSet="/chat/edge-phone.svg" />
        <img src="/chat/edge-desktop.svg" alt="" className="h-full w-full object-cover object-bottom" />
      </picture>
    </div>
  );
}
