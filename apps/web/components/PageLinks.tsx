// The links to the pages about the site, as their headers and footers show them.

import { CONTACT_EMAIL, PAGES, SOURCE_URL } from "@/lib/site";

export default function PageLinks({ current, more }: { current: string; more?: boolean }) {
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
