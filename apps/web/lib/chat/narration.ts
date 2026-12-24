// The message the client sends after a resume or LinkedIn upload, telling the
// agent what was parsed so it can react in its own voice. Lives here rather
// than inside ConversationPanel so scripts/measure-tokens.ts sends exactly what
// a real browser sends.

export interface UploadResult {
  playback?: string;
  canSearch?: boolean;
  replacedResume?: boolean;
}

export function uploadNarration(label: string, result: UploadResult): string {
  return [
    `(system: i uploaded my ${label} and it parsed. here's what you extracted: ${result.playback ?? "profile built"})`,
    result.canSearch === false
      ? "(system note: there still isn't enough to search on, so ask for whatever is missing.)"
      : "",
    // Only on a REPLACEMENT, never a first upload. The distinction is made
    // server-side, where the previous resumePath is actually known; the agent
    // cannot infer it from the parsed text.
    result.replacedResume
      ? "(system note: this REPLACED a resume they already had. offer them a clean chat, don't start one yourself.)"
      : "",
    "react to this naturally, then keep going.",
  ]
    .filter(Boolean)
    .join("\n");
}
