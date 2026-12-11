// How a run ended. 'failed' is what alerts someone.

export type RunStatus = "ok" | "partial" | "failed";

/** Above this share of companies failing, the cause is ours, not theirs. */
export const MAX_FAILED_SHARE = 0.25;

export function tooManyFailed(failed: number, attempted: number): boolean {
  return attempted > 0 && failed / attempted > MAX_FAILED_SHARE;
}

/**
 * Whether "not listed lately" can be blamed on the job. Not when no board was
 * read (an earlier stage failed) or when too many companies failed.
 */
export function canExpire(failed: number, attempted: number): boolean {
  return attempted > 0 && !tooManyFailed(failed, attempted);
}

export function runStatus(r: {
  stageErrors: number;
  sourceErrors: number;
  failed: number;
  attempted: number;
}): RunStatus {
  if (r.stageErrors > 0 || tooManyFailed(r.failed, r.attempted)) return "failed";
  return r.failed > 0 || r.sourceErrors > 0 ? "partial" : "ok";
}
