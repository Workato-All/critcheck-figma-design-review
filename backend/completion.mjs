/**
 * Abandonment detection.
 *
 * A headless turn ends when the agent stops calling tools, so an agent that
 * announces "the batch agents are running, I'll synthesize once they report
 * back" ends its own run — the sub-agents are torn down with the session and
 * the job lands as "done" carrying a promise instead of a review.
 *
 * This can't be detected by counting annotations: a clean check, an all-out-of-scope
 * check, a review paused at the triage level gate, and every Ask run all
 * legitimately post nothing. What no valid ending does is commit to work that
 * will happen after the turn — so that's what we look for.
 */

// Deliberately narrow: each pattern is a claim about the future, not a hedge or
// a question. "Which levels should I post?" and "no issues found" must pass.
const ABANDONMENT_PATTERNS = [
  /\b(?:running|working) in the background\b/i,
  /\bI'?ll (?:wait|synthesize|report|post|deliver|summarize|resume|continue)\b/i,
  /\bwaiting (?:for|on) (?:their|the|these|those|its) \w+/i,
  /\bonce (?:they|it|those|these|the \w+) (?:report|finish|complete|come back|return)/i,
  // "…as soon as they complete" is the same promise as "once they complete";
  // observed in the wild and previously missed by every pattern here.
  /\bas soon as (?:they|it|those|these|the \w+) (?:report|finish|complete|come back|return)/i,
  /\b(?:kicked off|launched|spawned|started) \d+ .{0,40}\bagents?\b/i,
  // "The five batch agents … are still running" — a status claim rather than a
  // launch verb, so anchored on agents/batches to keep it off a *design's*
  // running job ("the loading state shows the job is still running").
  /\b(?:sub-?agents?|agents?|batch(?:es)?)\b[^.!?]{0,80}\b(?:are|is) still (?:running|working|in progress)\b/i,
  /\bcompletion notifications?\b/i,
  /\bstand by\b/i,
];

// Terminal SDK/provider error text can arrive in the same `result` field as a
// successful assistant answer. It must never be shown as a completed review.
const INFRASTRUCTURE_ERROR_PATTERNS = [
  /^API Error:/i,
  /response stalled mid-stream/i,
  /response above may be incomplete/i,
];

export function isInfrastructureErrorResult(result) {
  const text = String(result ?? "").trim();
  return Boolean(text) && INFRASTRUCTURE_ERROR_PATTERNS.some((re) => re.test(text));
}

export function infrastructureJobError(result) {
  const text = String(result ?? "").trim();
  return `The model provider ended the review with an incomplete response: ${text}`;
}

/**
 * True when a finished run's final text promises work it never did.
 * An empty result counts: the turn produced no answer at all.
 */
export function isAbandonedResult(result) {
  const text = String(result ?? "").trim();
  if (!text) return true;
  return ABANDONMENT_PATTERNS.some((re) => re.test(text));
}

/** Sent back into the same session to recover the run in one extra turn. */
export const RECOVERY_NUDGE = [
  "STOP — your turn ended, which terminated every background sub-agent you were waiting on.",
  "Their results are gone and no notification will ever arrive. This is a headless run:",
  "the session ends the moment you reply without calling a tool, so you cannot wait for anything.",
  "",
  "Redo the outstanding work now, in this turn, yourself:",
  "- Re-run the frame batches synchronously (foreground sub-agents only, all launched in one message),",
  "  or review the frames directly in this context if that is faster.",
  "- Then stage the annotations the user's level choice allows and give the summary in the skill's",
  "  output format — staged annotation counts only, never restated in the reply.",
  "",
  "Do not describe a plan, do not announce agents, and do not end your turn until annotations are",
  "staged (or you have stated that there is nothing to stage) and the summary is written.",
].join("\n");

/** One recovery attempt per job — a second failure is a real failure. */
export const MAX_RECOVERY_ATTEMPTS = 1;

export function abandonedJobError(attempts) {
  return (
    `The review ended without finishing: the agent handed off to background sub-agents, ` +
    `which are terminated when the headless turn ends. ` +
    `${attempts} recovery attempt${attempts === 1 ? "" : "s"} also failed to produce a review. ` +
    `Re-run the check; if this repeats, the fan-out step needs narrower batches.`
  );
}
