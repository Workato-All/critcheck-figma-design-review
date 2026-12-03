import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  MAX_RECOVERY_ATTEMPTS,
  RECOVERY_NUDGE,
  abandonedJobError,
  infrastructureJobError,
  isAbandonedResult,
  isInfrastructureErrorResult,
} from "./completion.mjs";

const here = dirname(fileURLToPath(import.meta.url));

test("a run that hands off to background agents counts as abandoned", () => {
  const abandoned = [
    "The four batch agents are running in the background. I'll wait for their completion notifications before synthesizing results and staging annotations.",
    "I've kicked off 8 parallel copy-sweep agents covering all 26 in-scope frames — once they report back, I'll stage Blocker and High-Priority annotations.",
    "Waiting for their results now.",
    "Batches launched. Stand by.",
    "I'll summarize as soon as the sweeps complete.",
    // Observed verbatim in a real run; every pattern above missed it, because it
    // reports status ("are still running") instead of naming a launch, and
    // promises to "resume" rather than to wait or synthesize.
    'All five background evidence-gathering agents (batches A–E, covering all 28 frames in "P1 · Entry") are still running. I\'ll resume automatically as soon as they complete — no action needed in the meantime.',
    "The 3 batch agents are still working. I'll stage annotations once they return.",
    "", // empty final turn — the reply that returned no answer
    "   ",
    null,
    undefined,
  ];
  for (const result of abandoned) {
    assert.equal(isAbandonedResult(result), true, JSON.stringify(result));
  }
});

test("legitimate zero-annotation endings are not abandoned", () => {
  const valid = [
    // Clean check — nothing to stage.
    "Copy check complete. No copy violations found across the 12 in-scope frames.",
    // Level gate — terminal, awaiting the user's reply.
    "Found 14 issues: 2 Blockers, 5 High-Priority, 4 Medium-Priority, 3 nitpicks. How many triage levels should I stage?",
    // Everything out of scope — reported in chat, nothing staged.
    "All 3 findings sit outside the section you own, so I staged no annotations. They're listed below for context.",
    // Ask about this file — never stages.
    "The empty state appears only on the Connections tab; the Recipes tab skips straight to the list. Screens 4 and 7 differ only in the header copy.",
    // Verdict run.
    "NOT READY for handoff — 2 Blockers must be resolved first. Both are staged for the canvas.",
    // A question about the design, not a promise about the run.
    "Should the error state reuse the toast pattern? I'll need your call before flagging it either way.",
    // Past tense: the work happened.
    "I ran 4 batch agents across the 11 canonical frames and staged 9 annotations.",
    "Staged 6 annotations. The remaining 8 nitpicks are enumerated below rather than staged.",
    // A *design* describing running work — must not trip the still-running rule.
    "The loading state shows the import job is still running, but no failure counterpart is drawn.",
    "Everything is clean — no action needed before handoff.",
    // Per-batch progress narration is a report on finished work, not a promise.
    "Batch 4/5 done — 7 findings. Continuing.",
  ];
  for (const result of valid) {
    assert.equal(isAbandonedResult(result), false, result.slice(0, 60));
  }
});

test("provider error text is never accepted as a completed review", () => {
  const stalled = "API Error: Response stalled mid-stream. The response above may be incomplete.";
  assert.equal(isInfrastructureErrorResult(stalled), true);
  assert.match(infrastructureJobError(stalled), /incomplete response/i);
  assert.equal(isInfrastructureErrorResult("Copy check complete. No issues found."), false);
});

test("recovery is bounded and explains itself", () => {
  assert.equal(MAX_RECOVERY_ATTEMPTS, 1);
  // The nudge must not itself read as a promise, or recovery would never settle.
  assert.equal(isAbandonedResult(RECOVERY_NUDGE), false);
  assert.match(RECOVERY_NUDGE, /headless run/i);
  assert.match(RECOVERY_NUDGE, /foreground/i);
  assert.match(abandonedJobError(1), /1 recovery attempt /);
  assert.match(abandonedJobError(2), /2 recovery attempts /);
});

test("the job runner recovers in-session, then fails the job", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  // Recovery resumes the SAME session rather than starting a fresh review.
  assert.match(source, /rawPrompt: RECOVERY_NUDGE, resumeSessionId: job\.sessionId/);
  assert.match(source, /job\.recoveries < MAX_RECOVERY_ATTEMPTS/);
  // An unrecovered run must not be reported as a successful review.
  assert.match(source, /job\.status = "error";\s*\n\s*job\.error = abandonedJobError/);
  assert.match(source, /job\.error = infrastructureJobError\(result\)/);
  // User cancellation stays canceled; a wall-clock abort is a visible error.
  assert.match(source, /job\.status = job\.deadlineExceededAt \? "error" : "canceled"/);
  assert.match(source, /recoveries: job\.recoveries/);
});
