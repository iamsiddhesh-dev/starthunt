// The markdown parser is about 55 KB compressed, and nothing before the chat
// needs it. It is fetched when the chat opens; until it lands, which is rarely
// long enough to see, the text shows as written.

import { lazy, Suspense, type ComponentProps } from "react";
import type Markdown from "./Markdown";

export const loadMarkdown = () => import("./Markdown");
const Loaded = lazy(loadMarkdown);

export default function LazyMarkdown(props: ComponentProps<typeof Markdown>) {
  return (
    <Suspense fallback={props.text}>
      <Loaded {...props} />
    </Suspense>
  );
}
