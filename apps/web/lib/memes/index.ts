// A meme for a mood, from Klipy's search. Null is a normal answer the caller
// must handle, not an error: an agent that skips a meme is fine, one that shows
// a broken image is not.

import { searchKlipy } from "./klipy";

export const MEME_MOODS = [
  "ghosted",
  "rejected",
  "low-match",
  "grind",
  "first-apply",
  "offer",
  "hyped",
  "market-cooked",
  "overqualified-underpaid",
] as const;

export type MemeMood = (typeof MEME_MOODS)[number];

export async function pickMeme(mood: MemeMood, query?: string): Promise<{ url: string; alt: string } | null> {
  const words = mood.replace(/-/g, " ");
  const url = await searchKlipy(`${query?.trim() || words} meme`);
  return url ? { url, alt: `${words} reaction gif` } : null;
}
