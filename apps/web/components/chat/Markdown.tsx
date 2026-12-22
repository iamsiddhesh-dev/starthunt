// Everything the model writes, shown as the markdown it is: CommonMark plus the
// GitHub extensions (tables, task lists, strikethrough, bare links), with single
// line breaks kept, as chat text expects.
//
// It is also text a stranger may have steered, so two things are not shown as
// asked: raw HTML stays text, and an image is only its description, since loading
// one tells its server who is reading.

import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remend from "remend";

/**
 * A link may be clicked only if its address is written out in the text. The
 * server removes links nobody gave us by reading that text, and markdown can
 * spell an address so that it does not look like one there (`https&#58;//`).
 */
const clickable = (href: string | undefined, source: string): href is string =>
  !!href && /^(https?:|mailto:)/i.test(href) && source.includes(href);

// What the server leaves where it took a link out of `[label](address)`.
// The label is bounded: without it a long run of "[" takes quadratic time.
const tidy = (text: string) => text.replace(/\[([^\[\]\n]{0,200})\]\(\(link removed\)\)/g, "$1 (link removed)");

const block = "my-2 first:mt-0 last:mb-0";
const heading = "mt-3 mb-1 font-semibold first:mt-0";

function components(source: string, inline: boolean): Components {
  return {
    p: ({ children }) => (inline ? <>{children}</> : <p className={block}>{children}</p>),
    h1: ({ children }) => <h3 className={`${heading} text-[17px]`}>{children}</h3>,
    h2: ({ children }) => <h3 className={`${heading} text-[16px]`}>{children}</h3>,
    h3: ({ children }) => <h4 className={heading}>{children}</h4>,
    h4: ({ children }) => <h4 className={heading}>{children}</h4>,
    h5: ({ children }) => <h5 className={heading}>{children}</h5>,
    h6: ({ children }) => <h6 className={heading}>{children}</h6>,
    ul: ({ children, className }) => (
      // A task list has its own boxes in place of bullets.
      <ul className={`${block} space-y-0.5 ${className ? "pl-1" : "list-disc pl-5"}`}>{children}</ul>
    ),
    ol: ({ children, start }) => (
      <ol start={start} className={`${block} list-decimal space-y-0.5 pl-5`}>
        {children}
      </ol>
    ),
    li: ({ children, className }) => <li className={className ? "list-none" : undefined}>{children}</li>,
    blockquote: ({ children }) => (
      <blockquote className={`${block} border-l-2 border-white/30 pl-3 text-zinc-300`}>{children}</blockquote>
    ),
    hr: () => <hr className="my-3 border-white/15" />,
    pre: ({ children }) => (
      <pre className={`${block} scroll-slim overflow-x-auto rounded-lg border border-white/10 bg-black/45 p-2.5 text-[12.5px] leading-relaxed [&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-[1em]`}>
        {children}
      </pre>
    ),
    code: ({ children, className }) => (
      <code className={`rounded-md border border-white/10 bg-black/35 px-1 py-px font-mono text-[0.88em] ${className ?? ""}`}>
        {children}
      </code>
    ),
    table: ({ children }) => (
      <div className={`${block} scroll-slim overflow-x-auto`}>
        <table className="border-collapse text-[13px]">{children}</table>
      </div>
    ),
    th: ({ children, style }) => (
      <th style={style} className="border border-white/15 bg-white/5 px-2 py-1 text-left font-semibold">
        {children}
      </th>
    ),
    td: ({ children, style }) => (
      <td style={style} className="border border-white/15 px-2 py-1 align-top">
        {children}
      </td>
    ),
    a: ({ href, children }) =>
      clickable(href, source) ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="underline [overflow-wrap:anywhere]">
          {children}
        </a>
      ) : (
        <span>{children}</span>
      ),
    img: ({ alt }) => <span>{alt}</span>,
  };
}

export default function Markdown({
  text,
  streaming = false,
  inline = false,
}: {
  text: string;
  /** Still being written: close what is open, so no stray marks flash by. */
  streaming?: boolean;
  /** Inside a line of other text, so paragraphs are not boxed. */
  inline?: boolean;
}) {
  const source = tidy(text);
  const body = (
    <ReactMarkdown
      // One tilde is "about" in chat ("~5 min"), so only two strike through.
      remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkBreaks]}
      components={components(source, inline)}
    >
      {streaming ? remend(source) : source}
    </ReactMarkdown>
  );
  return inline ? body : <div className="break-words">{body}</div>;
}
