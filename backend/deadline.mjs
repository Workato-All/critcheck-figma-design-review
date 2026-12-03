// Product backstop for a provider/model run that is alive but making no useful
// progress. These are deliberately looser than the evaluation release gates:
// the evaluator rejects slow candidates; the backend backstop protects the
// single-job queue from a hang.
export const ORDINARY_JOB_WALL_MS = 30 * 60 * 1000;
export const PRE_HANDOFF_JOB_WALL_MS = 90 * 60 * 1000;

export function jobWallClockLimitMs(request = {}) {
  const modes = Array.isArray(request.modes)
    ? request.modes
    : request.mode ? [request.mode] : [];
  return modes.includes("pre_handoff_audit")
    ? PRE_HANDOFF_JOB_WALL_MS
    : ORDINARY_JOB_WALL_MS;
}

export function jobWallClockError(limitMs) {
  return `Review exceeded the ${(limitMs / 60000).toFixed(0)}-minute product wall-clock backstop.`;
}
