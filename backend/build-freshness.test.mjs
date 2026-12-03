import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpBuildProblem, mcpBuildStatus } from "./build-freshness.mjs";

const BEFORE = new Date("2026-09-30T16:00:00Z");
const AFTER = new Date("2026-10-27T16:00:00Z");

function repo(layout) {
  const root = mkdtempSync(join(tmpdir(), "build-freshness-"));
  for (const [path, mtime] of Object.entries(layout)) {
    const file = join(root, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "");
    utimesSync(file, mtime, mtime);
  }
  return root;
}

test("a build newer than its sources is fresh", () => {
  const root = repo({
    "src/index.ts": BEFORE, "src/annotations.ts": BEFORE,
    "dist/index.js": AFTER, "dist/annotations.js": AFTER,
  });
  try {
    assert.deepEqual(mcpBuildStatus(root), { state: "fresh", files: [] });
    assert.equal(mcpBuildProblem(mcpBuildStatus(root), root), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a source edited after the build is stale, even when index.js is current", () => {
  // The Sep 30 dist/ this guards against: built before issue_key was added.
  const root = repo({
    "src/index.ts": BEFORE, "src/annotations.ts": AFTER,
    "dist/index.js": AFTER, "dist/annotations.js": BEFORE,
  });
  try {
    const status = mcpBuildStatus(root);
    assert.deepEqual(status, { state: "stale", files: ["annotations"] });
    const problem = mcpBuildProblem(status, root);
    assert.match(problem, /out of date \(annotations changed since the last build\)/);
    assert.match(problem, /npm run build/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a source with no built file counts as stale, including in subfolders", () => {
  const root = repo({ "src/index.ts": BEFORE, "src/lib/extra.ts": BEFORE, "dist/index.js": AFTER });
  try {
    assert.deepEqual(mcpBuildStatus(root), { state: "stale", files: ["lib/extra"] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a missing dist/index.js says the tools haven't been built", () => {
  const root = repo({ "src/index.ts": BEFORE });
  try {
    const status = mcpBuildStatus(root);
    assert.equal(status.state, "missing");
    assert.match(mcpBuildProblem(status, root), /haven't been built yet/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("test and declaration files never make a build look stale", () => {
  const root = repo({
    "src/index.ts": BEFORE, "src/index.test.ts": AFTER, "src/types.d.ts": AFTER,
    "dist/index.js": AFTER,
  });
  try {
    assert.equal(mcpBuildStatus(root).state, "fresh");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("with no src/ there is nothing to compare, so it never blocks or warns", () => {
  const root = repo({ "dist/index.js": AFTER });
  try {
    const status = mcpBuildStatus(root);
    assert.equal(status.state, "unknown");
    assert.equal(mcpBuildProblem(status, root), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a long list of stale files is trimmed to the first three", () => {
  const problem = mcpBuildProblem({ state: "stale", files: ["a", "b", "c", "d", "e"] }, "/repo");
  assert.match(problem, /\(a, b, c and 2 more changed/);
});

test("the notice names a folder only when asked to, so API responses stay path-free", () => {
  for (const status of [{ state: "stale", files: ["a"] }, { state: "missing", files: [] }]) {
    const anonymous = mcpBuildProblem(status);
    assert.match(anonymous, /npm run build` in the CritCheck folder, then/);
    assert.equal(anonymous.includes(" in /"), false);
    assert.match(mcpBuildProblem(status, "/repo"), /npm run build` in \/repo, then/);
  }
});
