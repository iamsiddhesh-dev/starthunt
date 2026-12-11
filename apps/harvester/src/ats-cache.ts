// Which board a company uses is remembered on its row. Reading that back turns
// a careers-page scan plus slug guessing into one request.

export type AtsState = {
  id: string;
  atsType: string | null;
  atsSlug: string | null;
  atsStatus: string | null;
  atsCheckedAt: Date | null;
};

const DAY = 86_400_000;

// How long "this company has no board" is believed. Spread over two weeks by id,
// so companies first checked on one day don't all come due on one day again.
export function notFoundTtlDays(id: string): number {
  return 14 + (parseInt(id.slice(0, 2), 16) % 14 || 0);
}

export function atsPlan(c: AtsState, now: Date): "cached" | "resolve" | "skip" {
  // 'error' keeps its slug: the last fetch failed, which says little about the board.
  if (c.atsType && c.atsSlug && (c.atsStatus === "found" || c.atsStatus === "error")) return "cached";
  if (
    c.atsStatus === "not_found" &&
    c.atsCheckedAt &&
    now.getTime() - c.atsCheckedAt.getTime() < notFoundTtlDays(c.id) * DAY
  ) {
    return "skip";
  }
  return "resolve";
}
