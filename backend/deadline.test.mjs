import test from "node:test";
import assert from "node:assert/strict";
import {
  ORDINARY_JOB_WALL_MS,
  PRE_HANDOFF_JOB_WALL_MS,
  jobWallClockError,
  jobWallClockLimitMs,
} from "./deadline.mjs";

test("ordinary reviews and Ask runs have a 30-minute runaway backstop", () => {
  assert.equal(ORDINARY_JOB_WALL_MS, 30 * 60 * 1000);
  assert.equal(jobWallClockLimitMs({ modes: ["copy_check"] }), ORDINARY_JOB_WALL_MS);
  assert.equal(jobWallClockLimitMs({ kind: "ask" }), ORDINARY_JOB_WALL_MS);
});

test("Pre-handoff gets the wider 90-minute product backstop", () => {
  assert.equal(PRE_HANDOFF_JOB_WALL_MS, 90 * 60 * 1000);
  assert.equal(
    jobWallClockLimitMs({ modes: ["pre_handoff_audit"] }),
    PRE_HANDOFF_JOB_WALL_MS,
  );
  assert.equal(jobWallClockLimitMs({ mode: "pre_handoff_audit" }), PRE_HANDOFF_JOB_WALL_MS);
});

test("the timeout error states the enforced wall-clock ceiling", () => {
  assert.match(jobWallClockError(ORDINARY_JOB_WALL_MS), /30-minute product wall-clock backstop/);
});
