import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  HEADLESS_PERMISSION_OPTIONS,
  authorizeHeadlessTool,
  headlessPermissionOptions,
  permissionDeniedError,
} from "./agent-config.mjs";

const here = dirname(fileURLToPath(import.meta.url));

test("headless reviews authorize Figma plus the safe skill/reference tools", async () => {
  assert.equal(HEADLESS_PERMISSION_OPTIONS.permissionMode, "default");
  assert.equal(typeof HEADLESS_PERMISSION_OPTIONS.canUseTool, "function");
  assert.deepEqual(HEADLESS_PERMISSION_OPTIONS.allowedTools, []);
  assert.equal(
    (await authorizeHeadlessTool("mcp__figma-critique__figma_read_page", { url: "x" }))
      .behavior,
    "allow",
  );
  for (const tool of ["Skill", "Task", "Agent"]) {
    assert.equal((await authorizeHeadlessTool(tool, {})).behavior, "allow", tool);
  }
  assert.equal((await authorizeHeadlessTool("Bash", { command: "whoami" })).behavior, "deny");
});

test("job polling and CORS preflights bypass only the costly-route limiter", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  assert.match(source, /function skipCostlyRequestRateLimit\(req\)/);
  assert.match(source, /req\.method === "OPTIONS"/);
  assert.ok(source.includes("|| /^\\/jobs\\/[^/]+$/.test(req.path);"));
  assert.match(source, /skip: skipCostlyRequestRateLimit/);
});

test("sub-agent fan-out is forced into the foreground", async () => {
  for (const tool of ["Task", "Agent"]) {
    // Unset — the harness default is background, so it must be rewritten.
    const implicit = await authorizeHeadlessTool(tool, { prompt: "review batch 1" });
    assert.equal(implicit.behavior, "allow", tool);
    assert.equal(implicit.updatedInput.run_in_background, false, tool);
    assert.equal(implicit.updatedInput.prompt, "review batch 1", tool);

    const explicit = await authorizeHeadlessTool(tool, { prompt: "x", run_in_background: true });
    assert.equal(explicit.updatedInput.run_in_background, false, tool);

    // Already correct — passed through untouched.
    const foreground = { prompt: "x", run_in_background: false };
    assert.equal((await authorizeHeadlessTool(tool, foreground)).updatedInput, foreground, tool);

    // A simple batch may opt into Sonnet; the headless layer keeps that explicit
    // model selection while still forcing the work into the foreground.
    const sonnet = await authorizeHeadlessTool(tool, { prompt: "mechanical copy sweep", model: "sonnet" });
    assert.equal(sonnet.updatedInput.model, "sonnet", tool);
    assert.equal(sonnet.updatedInput.run_in_background, false, tool);
  }

  // Only the fan-out tools are rewritten; nothing else grows the flag.
  const skill = await authorizeHeadlessTool("Skill", { skill: "x" });
  assert.equal("run_in_background" in skill.updatedInput, false);
});

test("single-context reviews remove sub-agent tools", () => {
  const focused = headlessPermissionOptions({ disallowSubagents: true });
  assert.deepEqual([...focused.disallowedTools].sort(), ["Agent", "Bash", "Task"]);
  assert.deepEqual(headlessPermissionOptions().disallowedTools, ["Bash"]);
});

test("staged annotations must carry attribution from an active check", async () => {
  const authorize = headlessPermissionOptions({
    activeChecks: ["flow_hierarchy_check"],
  }).canUseTool;
  const tool = "mcp__figma-critique__figma_stage_annotations";
  assert.equal((await authorize(tool, {
    annotations: [{ message: "Finding", node_id: "1:2" }],
  })).behavior, "deny");
  assert.equal((await authorize(tool, {
    annotations: [{ message: "Finding", node_id: "1:2", source_checks: ["copy_check"] }],
  })).behavior, "deny");
  assert.equal((await authorize(tool, {
    annotations: [{ message: "Finding", node_id: "1:2", source_checks: ["flow_hierarchy_check"] }],
  })).behavior, "allow");
});

test("Ask about this file permission handler is read-only", async () => {
  const authorize = headlessPermissionOptions({ readOnly: true }).canUseTool;
  assert.equal(
    (await authorize("mcp__figma-critique__figma_read_page", { url: "x" })).behavior,
    "allow",
  );
  assert.equal(
    (await authorize("mcp__figma-critique__figma_stage_annotations", { annotations: [] })).behavior,
    "deny",
  );
});

test("Custom check can stage its own findings and cannot stage an unselected check", async () => {
  const authorize = headlessPermissionOptions({ activeChecks: ["custom_check"] }).canUseTool;
  const tool = "mcp__figma-critique__figma_stage_annotations";
  const annotation = { message: "Explain the consequence before confirming", node_id: "1:2", source_checks: ["custom_check"] };
  assert.equal((await authorize(tool, { annotations: [annotation] })).behavior, "allow");
  assert.equal((await authorize(tool, { annotations: [{ ...annotation, source_checks: ["state_check"] }] })).behavior, "deny");
  assert.equal((await authorize(tool, { annotations: [{ ...annotation, source_checks: [] }] })).behavior, "deny");
  const combined = headlessPermissionOptions({ activeChecks: ["copy_check", "custom_check"] }).canUseTool;
  assert.equal((await combined(tool, { annotations: [{ ...annotation, source_checks: ["copy_check", "custom_check"] }] })).behavior, "allow");
});

test("the review loop promotes SDK permission denials to job failures", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  assert.match(source, /message\.subtype === ["']permission_denied["']/);
  assert.match(source, /throw permissionDeniedError\(message\)/);
  assert.match(
    permissionDeniedError({ tool_name: "figma_status", decision_reason: "managed rule" }).message,
    /figma_status: managed rule/,
  );
});

test("reviews ask for a model the org allows, with a distinct fallback", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  const primary = source.match(/REVIEW_MODEL = process\.env\.REVIEW_MODEL \?\? "([^"]+)"/)?.[1];
  const fallback = source.match(/FALLBACK_SETTING = process\.env\.REVIEW_FALLBACK_MODEL \?\? "([^"]+)"/)?.[1];
  assert.ok(primary, "REVIEW_MODEL default not found");
  assert.ok(fallback, "REVIEW_FALLBACK_MODEL default not found");
  assert.equal(primary, "claude-opus-5-5", "the parent reviewer should start on Opus 5.5");
  assert.notEqual(primary, fallback, "the SDK rejects a fallback equal to the primary");
  // Fable 5 became org-restricted on 2026-07-22 and Claude Code silently served
  // Sonnet 5 instead — the model this skill's own eval scored at 31%.
  assert.doesNotMatch(primary, /fable/, "claude-fable-* is restricted by org policy");
  // An env override naming one model twice must not take every review down.
  assert.match(source, /FALLBACK_SETTING === REVIEW_MODEL \? null :/);
  assert.match(source, /REVIEW_FALLBACK_MODEL \? \{ fallbackModel: REVIEW_FALLBACK_MODEL \}/);
});

test("every Agent SDK query has a hard product budget ceiling", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  assert.match(source, /maxBudgetUsd,/);
  assert.match(source, /productBudgetForRequest\(job\.request\) - job\.usage\.costUsd/);
  assert.match(source, /productRunBudgetUsdMax: PRODUCT_RUN_BUDGET_USD/);
  assert.match(source, /disallowSubagents: isFocusedSingleContext/);
  assert.match(source, /\["copy_check", "flow_hierarchy_check", "simplify", "state_check"\]/);
  assert.match(source, /isCanonicalCopyFlow/);
  assert.match(source, /disallowSubagents: isFocusedSingleContext \|\| isCanonicalCopyFlow/);
});

test("the single-job queue has a product wall-clock runaway backstop", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  assert.match(source, /jobWallClockLimitMs\(job\.request\)/);
  assert.match(source, /job\.deadlineExceededAt = Date\.now\(\)/);
  assert.match(source, /job\.abort\.abort\(\)/);
  assert.match(source, /clearTimeout\(deadlineTimer\)/);
  assert.match(source, /deadlineAt: job\.deadlineAt/);
  assert.match(source, /deadlineExceededAt: job\.deadlineExceededAt/);
});

test("a model substitution reaches the logs and the job, instead of being dropped", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  // The substitution arrives as system/informational at level "warning", and the
  // resolved model on system/init — both were previously ignored.
  assert.match(source, /message\.subtype === ["']informational["'] && message\.level !== ["']info["']/);
  assert.match(source, /onNotice\?\.\(message\.content\)/);
  assert.match(source, /if \(message\.model\) onModel\?\.\(message\.model\)/);
  for (const subtype of ["model_refusal_fallback", "model_refusal_no_fallback"]) {
    assert.ok(
      source.includes(`message.subtype === "${subtype}"`) ||
        source.includes(`message.subtype === '${subtype}'`),
      subtype,
    );
  }
  // Recorded on the job (the plugin renders them) and printed for whoever runs
  // the backend.
  assert.match(source, /console\.warn\(`\[backend\] job \$\{job\.id\} notice:/);
  assert.match(source, /notices: job\.notices\.slice\(-10\)\.map/);
  assert.match(source, /model: job\.model/);
  assert.match(source, /Requested \$\{ACTIVE_MODEL\}, but this run is on \$\{model\}/);

  const ui = await readFile(resolve(here, "..", "figma-plugin", "ui.html"), "utf8");
  assert.match(ui, /renderNotices\("runNotices", job\.notices\)/);
  assert.match(ui, /renderNotices\("resultNotices", job\.notices\)/);
});

test("API responses carry no local paths", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  const start = source.indexOf('app.get("/health"');
  assert.ok(start > 0, "/health route not found");
  const health = source.slice(start, source.indexOf("\napp.", start + 1));
  assert.doesNotMatch(health, /repoRoot|mcpServer/);
  // The job notice is returned by /jobs, so it must not name the repo folder.
  assert.match(source, /addNotice\(job, buildProblem\)/);
  assert.match(source, /mcpBuildProblem\(mcpBuildStatus\(REPO_ROOT\)\);/);
});

test("file tools fail closed unless a repo root is configured, and the server configures one", async () => {
  for (const tool of ["Read", "Glob", "Grep"]) {
    assert.equal((await authorizeHeadlessTool(tool, { file_path: "/x", pattern: "*" })).behavior, "deny", tool);
  }
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  assert.match(
    source,
    /fileAccess: \{\s*repoRoot: REPO_ROOT,\s*tokenPath: FIGMA_OAUTH_TOKEN_PATH,\s*sessionDir: \(\) => claudeSessionDir\(REPO_ROOT, sessionId\),\s*\}/,
  );
  assert.match(source, /sessionId = message\.session_id;/);
});

test("no shell, and secrets inside the repo are denied before the SDK can auto-allow a read", () => {
  const rules = headlessPermissionOptions({ fileAccess: { repoRoot: "/repo", tokenPath: "/var/lib/tokens.json" } }).disallowedTools;
  // The SDK auto-approves read-only shell commands (grep -r, tail) in the
  // working directory without asking the permission callback.
  assert.ok(rules.includes("Bash"));
  for (const rule of ["Read(**/.env)", "Read(**/.env.*)", "Read(**/*oauth-tokens*)", "Read(./data/**)", "Read(./.git/**)"]) {
    assert.ok(rules.includes(rule), rule);
  }
  assert.ok(rules.includes("Read(//var/lib/tokens.json)"), "a token file configured elsewhere is named explicitly");
});

