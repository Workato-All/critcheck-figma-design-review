import test from "node:test";
import assert from "node:assert/strict";
import {
  agentCompletionFrom,
  applyTaskUpdate,
  eventsSince,
  figmaNodeIds,
  mergeUsage,
  plainToolName,
  publicTasks,
  serverOf,
  taskUpdateFrom,
  toolDetail,
  toolEventsFrom,
  toolResultsFrom,
  pendingAnnotationsFromToolResult,
  stagedAnnotationsReceived,
  stagingShortfallNotice,
  usageFrom,
} from "./trace.mjs";

// Fixtures are the real messages captured from SDK 0.3.210 with subagents
// forced foreground, trimmed of uuid/session noise — not invented shapes.

const MAIN_TOOL_USE = {
  type: "assistant",
  parent_tool_use_id: null,
  message: {
    content: [
      {
        type: "tool_use",
        name: "mcp__figma-critique__figma_read_page",
        id: "toolu_main1",
        input: { nodeIds: ["1:2", " 3:4 ", ""] },
      },
    ],
  },
};

const SUBAGENT_TOOL_USE = {
  type: "assistant",
  parent_tool_use_id: "toolu_01Gvo4tSL4hYiSb1BCBh6MsX",
  subagent_type: "general-purpose",
  task_description: "Read package.json version field",
  message: {
    content: [{ type: "tool_use", name: "Read", id: "toolu_01Jcy", input: { file_path: "/x/package.json" } }],
  },
};

const TASK_STARTED = {
  type: "system",
  subtype: "task_started",
  task_id: "a01fcb3450cef385c",
  tool_use_id: "toolu_01Gvo4tSL4hYiSb1BCBh6MsX",
  description: "Read package.json version field",
  subagent_type: "general-purpose",
  task_type: "local_agent",
  prompt: "Read the file package.json and extract the version. SECRET_PRD_TEXT",
};

const TASK_PROGRESS = {
  type: "system",
  subtype: "task_progress",
  task_id: "a01fcb3450cef385c",
  tool_use_id: "toolu_01Gvo4tSL4hYiSb1BCBh6MsX",
  description: "Reading package.json",
  subagent_type: "general-purpose",
  usage: { total_tokens: 17538, tool_uses: 1, duration_ms: 2558 },
  last_tool_name: "Read",
};

const TASK_UPDATED = {
  type: "system",
  subtype: "task_updated",
  task_id: "a01fcb3450cef385c",
  patch: { status: "completed", end_time: 1785311802421 },
};

const TASK_NOTIFICATION = {
  type: "system",
  subtype: "task_notification",
  task_id: "a01fcb3450cef385c",
  tool_use_id: "toolu_01Gvo4tSL4hYiSb1BCBh6MsX",
  status: "completed",
  usage: { total_tokens: 20971, tool_uses: 1, duration_ms: 4179 },
};

const AGENT_COMPLETION = {
  type: "user",
  parent_tool_use_id: null,
  message: { content: [{ type: "tool_result", content: "0.2.0" }] },
  tool_use_result: {
    status: "completed",
    agentId: "a01fcb3450cef385c",
    agentType: "general-purpose",
    content: "0.2.0",
    resolvedModel: "claude-haiku-4-5-20251001",
    totalDurationMs: 4179,
    totalTokens: 20971,
    totalToolUseCount: 1,
  },
};

test("an MCP tool call reports its server, plain name, and touched nodes", () => {
  const [event] = toolEventsFrom(MAIN_TOOL_USE);
  assert.equal(event.tool, "figma_read_page");
  assert.equal(event.raw, "mcp__figma-critique__figma_read_page");
  // The server was unknowable to the plugin before — the namespace was stripped.
  assert.equal(event.server, "figma-critique");
  assert.equal(event.toolUseId, "toolu_main1");
  assert.deepEqual(event.nodeIds, ["1:2", "3:4"]);
  assert.equal(event.parentId, null);
  assert.equal(event.subagentType, null);
});

test("a subagent's tool call is attributed to the subagent, not the orchestrator", () => {
  const [event] = toolEventsFrom(SUBAGENT_TOOL_USE);
  assert.equal(event.tool, "Read");
  assert.equal(event.server, "builtin");
  assert.equal(event.parentId, "toolu_01Gvo4tSL4hYiSb1BCBh6MsX");
  assert.equal(event.subagentType, "general-purpose");
  assert.equal(event.taskDescription, "Read package.json version field");
});

test("non-tool and malformed messages yield no events rather than throwing", () => {
  assert.deepEqual(toolEventsFrom({ type: "assistant", message: { content: [{ type: "text", text: "hi" }] } }), []);
  assert.deepEqual(toolEventsFrom({ type: "result", subtype: "success" }), []);
  assert.deepEqual(toolEventsFrom({ type: "assistant", message: {} }), []);
  assert.deepEqual(toolEventsFrom(null), []);
  assert.deepEqual(toolEventsFrom(undefined), []);
});

test("tool naming and node ids survive odd inputs", () => {
  assert.equal(plainToolName("Read"), "Read");
  assert.equal(serverOf("Read"), "builtin");
  assert.equal(serverOf("mcp__other-server__do_thing"), "other-server");
  // Not a real namespaced name; must not be reported as a server.
  assert.equal(serverOf("mcp__weird"), "builtin");
  assert.deepEqual(figmaNodeIds({ nodeId: "5:6" }), ["5:6"]);
  assert.deepEqual(figmaNodeIds({}), []);
  assert.deepEqual(figmaNodeIds(null), []);
});

test("task updates are read from every task_* subtype that carries signal", () => {
  const started = taskUpdateFrom(TASK_STARTED);
  assert.equal(started.phase, "started");
  assert.equal(started.description, "Read package.json version field");
  assert.equal(started.subagentType, "general-purpose");
  // The subagent's full prompt is where PRD text lives; it must never be copied
  // into a trace the plugin renders.
  assert.ok(!JSON.stringify(started).includes("SECRET_PRD_TEXT"));

  const progress = taskUpdateFrom(TASK_PROGRESS);
  assert.equal(progress.description, "Reading package.json");
  assert.equal(progress.lastTool, "Read");
  assert.deepEqual(progress.usage, { totalTokens: 17538, toolUses: 1, durationMs: 2558 });

  assert.equal(taskUpdateFrom(TASK_UPDATED).status, "completed");
  assert.equal(taskUpdateFrom(TASK_NOTIFICATION).phase, "done");
  assert.equal(taskUpdateFrom({ type: "system", subtype: "init" }), null);
  assert.equal(taskUpdateFrom(MAIN_TOOL_USE), null);
});

test("a task accumulates its live description and finishes once", () => {
  const tasks = new Map();
  applyTaskUpdate(tasks, taskUpdateFrom(TASK_STARTED), 1000);
  applyTaskUpdate(tasks, taskUpdateFrom(TASK_PROGRESS), 2000);

  let [task] = publicTasks(tasks);
  assert.equal(task.startedAt, 1000);
  assert.equal(task.endedAt, null, "still running");
  assert.equal(task.description, "Reading package.json");
  assert.equal(task.usage.totalTokens, 17538);

  // Completion carries no description — the last real one must survive, which is
  // the whole point of showing a live line.
  applyTaskUpdate(tasks, taskUpdateFrom(TASK_UPDATED), 3000);
  [task] = publicTasks(tasks);
  assert.equal(task.description, "Reading package.json");
  assert.equal(task.subagentType, "general-purpose");
  assert.equal(task.endedAt, 3000);
  assert.equal(task.status, "completed");

  // A later notification for the same task must not restamp the end time.
  applyTaskUpdate(tasks, taskUpdateFrom(TASK_NOTIFICATION), 4000);
  [task] = publicTasks(tasks);
  assert.equal(task.endedAt, 3000);
  assert.equal(task.usage.totalTokens, 20971, "usage still advances");
  assert.equal(publicTasks(tasks).length, 1, "one task, not four");
});

test("concurrent tasks stay separate and ordered by start", () => {
  const tasks = new Map();
  applyTaskUpdate(tasks, { id: "b", phase: "started", description: "Copy check" }, 2000);
  applyTaskUpdate(tasks, { id: "a", phase: "started", description: "State check" }, 1000);
  applyTaskUpdate(tasks, { id: "b", phase: "running", description: "Linting strings" }, 2500);
  const listed = publicTasks(tasks);
  assert.deepEqual(listed.map((t) => t.id), ["a", "b"]);
  assert.deepEqual(listed.map((t) => t.description), ["State check", "Linting strings"]);
  assert.equal(listed.filter((t) => !t.endedAt).length, 2);
});

test("a finished subagent reports the model it actually ran on", () => {
  const done = agentCompletionFrom(AGENT_COMPLETION);
  assert.equal(done.agentType, "general-purpose");
  assert.equal(done.status, "completed");
  assert.equal(done.resolvedModel, "claude-haiku-4-5-20251001");
  assert.equal(done.totalTokens, 20971);
  assert.equal(done.totalToolUseCount, 1);
});

test("each allowlisted tool contributes one short, publishable line", () => {
  assert.equal(toolDetail("Skill", { skill: "copy-check", args: "PRD: ..." }), "copy-check");
  assert.equal(
    toolDetail("Read", { file_path: "/repo/.claude/skills/copy-check/SKILL.md" }),
    "copy-check/SKILL.md",
  );
  assert.equal(toolDetail("Grep", { pattern: "figma_post", path: "/repo" }), "figma_post");
  assert.equal(toolDetail("figma_read_page", { url: "https://figma.com/x", nodeIds: ["1:2", "3:4"] }), "2 nodes: 1:2, 3:4");
  assert.equal(toolDetail("figma_read_page", { url: "https://figma.com/x" }), "whole page");
  assert.equal(
    toolDetail("figma_read_copy_inventory", { scopeNodeIds: ["140:4428"] }),
    "1 node: 140:4428",
  );
  assert.equal(
    toolDetail("figma_read_flow_inventory", { scopeNodeIds: ["1:1", "2:2"] }),
    "2 nodes: 1:1, 2:2",
  );
  assert.equal(
    toolDetail("figma_read_simplify_inventory", { scopeNodeIds: ["62:12094"] }),
    "1 node: 62:12094",
  );
  assert.equal(
    toolDetail("figma_read_state_inventory", { scopeNodeIds: ["238:17993"] }),
    "1 node: 238:17993",
  );
  assert.equal(
    toolDetail("figma_screenshot", { nodeIds: ["1:1", "2:2", "3:3", "4:4", "5:5"] }),
    "5 nodes: 1:1, 2:2, 3:3 +2",
  );
  assert.equal(toolDetail("figma_stage_annotations", { annotations: [{}, {}, {}] }), "3 annotations staged");
  assert.equal(toolDetail("figma_stage_annotations", { annotations: [{}] }), "1 annotation staged");
  assert.equal(toolDetail("figma_diff", { since: "2026-07-01" }), "since 2026-07-01");
  assert.equal(toolDetail("Task", { subagent_type: "general-purpose", description: "Copy sweep of Settings" }),
    "general-purpose: Copy sweep of Settings");
});

test("the detail allowlist refuses to publish requirements text or unknown tools", () => {
  const prd = "PRD: users must be able to rotate the widget. CONFIDENTIAL_ROADMAP";
  // The two fields that actually carry requirements text into a run.
  assert.ok(!toolDetail("Task", { subagent_type: "x", description: "d", prompt: prd }).includes("CONFIDENTIAL"));
  assert.equal(toolDetail("Skill", { skill: "copy-check", args: prd }), "copy-check");
  // Annotation bodies are the findings themselves — count only, never text.
  assert.equal(toolDetail("figma_stage_annotations", { annotations: [{ message: prd, node_id: "1:2" }] }), "1 annotation staged");

  // An unlisted tool must contribute nothing rather than a best-effort dump, so
  // a newly allowed tool cannot start leaking by default.
  assert.equal(toolDetail("Bash", { command: `echo ${prd}` }), null);
  assert.equal(toolDetail("WebFetch", { url: "https://internal/prd", prompt: prd }), null);
  assert.equal(toolDetail("SomeFutureTool", { anything: prd }), null);
  assert.equal(toolDetail("Read", {}), null);
  assert.equal(toolDetail("Read", null), null);
});

test("a tool call carries its detail through to the event", () => {
  const [event] = toolEventsFrom({
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      content: [{
        type: "tool_use",
        name: "mcp__figma-critique__figma_stage_annotations",
        id: "toolu_p",
        input: { fileKey: "abc", annotations: [{ message: "secret finding", node_id: "1:2" }, {}] },
      }],
    },
  });
  assert.equal(event.detail, "2 annotations staged");
  assert.ok(!JSON.stringify(event).includes("secret finding"));
});

test("staging telemetry never exposes annotation bodies and pending output is captured privately", () => {
  const [event] = toolEventsFrom({
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      content: [{
        type: "tool_use",
        name: "mcp__figma-critique__figma_stage_annotations",
        id: "toolu_attr",
        input: {
          fileKey: "abc",
          annotations: [{
            message: "❓ secret finding text",
            node_id: "1:2",
            source_checks: ["flow_hierarchy_check", "copy_check", "copy_check"],
          }],
        },
      }],
    },
  });
  assert.equal(event.detail, "1 annotation staged");
  assert.ok(!JSON.stringify(event).includes("secret finding text"));
  assert.deepEqual(pendingAnnotationsFromToolResult(JSON.stringify({
    pendingAnnotations: [{
      finding_id: "finding-1", node_id: "1:2", issue_key: "empty-state-recovery", message: "secret finding text",
      severity: "high", category: "flow",
    }],
  })), [{
    finding_id: "finding-1", node_id: "1:2", issue_key: "empty-state-recovery", message: "secret finding text",
    severity: "high", category: "flow",
  }]);
});

test("findings from a stale MCP build are dropped but reported, not silent", () => {
  // The shape an MCP server built before issue_key existed returns.
  const stale = JSON.stringify({
    pendingAnnotations: Array.from({ length: 3 }, (_, i) => ({
      finding_id: `dc-${i}`, node_id: `1:${i}`, message: "Label is unclear",
      severity: "high", category: "copy",
    })),
  });
  assert.deepEqual(pendingAnnotationsFromToolResult(stale), []);
  assert.equal(stagedAnnotationsReceived(stale), 3);
  const notice = stagingShortfallNotice(3, 0);
  assert.match(notice, /staged 3 findings but couldn't read any of them/);
  assert.match(notice, /nothing will be added to Figma/);
  assert.match(notice, /npm run build/);
  assert.match(notice, /See docs\/troubleshooting\.md\./);
  assert.doesNotMatch(notice, /[@#]\w/, "the notice names no person or channel");
});

test("a staging shortfall names how many findings were skipped", () => {
  assert.match(stagingShortfallNotice(1, 0), /staged 1 finding but couldn't read it/);
  assert.match(stagingShortfallNotice(5, 3), /^2 of 5 staged findings couldn't be read and were skipped\./);
  // Nothing went missing, or nothing came back at all: no notice to give.
  assert.equal(stagingShortfallNotice(4, 4), null);
  assert.equal(stagingShortfallNotice(0, 0), null);
  assert.equal(stagedAnnotationsReceived("not json"), 0);
  assert.equal(stagedAnnotationsReceived(JSON.stringify({ other: [] })), 0);
});

test("tool results are matched by id and failures keep their reason", () => {
  const results = toolResultsFrom({
    type: "user",
    message: {
      content: [
        { type: "tool_result", tool_use_id: "toolu_a", content: "ok" },
        { type: "tool_result", tool_use_id: "toolu_b", is_error: true, content: "429 rate limited by Figma" },
        // Array-form content, which is what MCP tools return.
        { type: "tool_result", tool_use_id: "toolu_c", is_error: true, content: [{ type: "text", text: "node 9:9 not found" }] },
        { type: "text", text: "not a result" },
        { type: "tool_result", content: "no id, unmatchable" },
      ],
    },
  });
  assert.deepEqual(results.map((r) => r.toolUseId), ["toolu_a", "toolu_b", "toolu_c"]);
  assert.deepEqual(results.map((r) => r.ok), [true, false, false]);
  assert.equal(results[0].error, null);
  assert.equal(results[1].error, "429 rate limited by Figma");
  assert.equal(results[2].error, "node 9:9 not found");

  assert.deepEqual(toolResultsFrom({ type: "assistant", message: { content: [] } }), []);
  assert.deepEqual(toolResultsFrom(null), []);
});

test("a long error is clipped rather than passed through whole", () => {
  const [result] = toolResultsFrom({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: "x".repeat(500) }] },
  });
  assert.ok(result.error.length <= 140, `clipped to ${result.error.length}`);
  assert.ok(result.error.endsWith("…"));
});

test("a cursor delivers each event exactly once", () => {
  const events = Array.from({ length: 5 }, (_, i) => ({ tool: `t${i}` }));

  const first = eventsSince(events, 0, 0);
  assert.deepEqual(first.events.map((e) => e.tool), ["t0", "t1", "t2", "t3", "t4"]);
  assert.equal(first.eventCursor, 5);
  assert.equal(first.eventsGap, false);

  // Polling again with the returned cursor and nothing new: no repeats.
  const idle = eventsSince(events, 0, first.eventCursor);
  assert.deepEqual(idle.events, []);
  assert.equal(idle.eventCursor, 5);

  // Two more arrive; only those two come back.
  const grown = [...events, { tool: "t5" }, { tool: "t6" }];
  const next = eventsSince(grown, 0, first.eventCursor);
  assert.deepEqual(next.events.map((e) => e.tool), ["t5", "t6"]);
  assert.equal(next.eventCursor, 7);
});

test("a client behind the buffer is told, not silently skipped past", () => {
  // 100 events happened; the front 98 were trimmed, so only 98 and 99 are held.
  const held = [{ tool: "t98" }, { tool: "t99" }];

  const behind = eventsSince(held, 98, 10);
  assert.equal(behind.eventsGap, true, "cursor predates the buffer");
  assert.deepEqual(behind.events.map((e) => e.tool), ["t98", "t99"], "re-sends what is left");
  assert.equal(behind.eventCursor, 100);

  // Exactly at the buffer start is not a gap.
  const atEdge = eventsSince(held, 98, 98);
  assert.equal(atEdge.eventsGap, false);
  assert.deepEqual(atEdge.events.map((e) => e.tool), ["t98", "t99"]);

  const partway = eventsSince(held, 98, 99);
  assert.deepEqual(partway.events.map((e) => e.tool), ["t99"]);
});

test("a missing or nonsense cursor falls back to the trailing window", () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ tool: `t${i}` }));

  // An older plugin build sends no cursor and must keep working.
  const legacy = eventsSince(many, 0, null);
  assert.equal(legacy.events.length, 50);
  assert.equal(legacy.events[0].tool, "t70");
  assert.equal(legacy.eventCursor, 120);

  assert.equal(eventsSince(many, 0, NaN).events.length, 50);
  // A cursor past the end must not read backwards off the buffer.
  assert.deepEqual(eventsSince(many, 0, 9999).events, []);
  assert.deepEqual(eventsSince(many, 0, -5).events.length, 120);
  assert.deepEqual(eventsSince(null, 0, 0).events, []);
});

test("unrelated tool_use_result shapes are not mistaken for subagent results", () => {
  // ToolSearch and MCP tools carry their own shapes under the same field.
  const toolSearch = {
    type: "user",
    tool_use_result: { matches: [], query: "x", total_deferred_tools: 12 },
  };
  assert.equal(agentCompletionFrom(toolSearch), null);
  assert.equal(agentCompletionFrom({ type: "user" }), null);
  assert.equal(agentCompletionFrom(MAIN_TOOL_USE), null);
});

// Field names/shape below are lifted from a captured SDKResultSuccess (via
// `claude -p --output-format json`).
const RESULT_SUCCESS = {
  type: "result",
  subtype: "success",
  total_cost_usd: 0.417789,
  duration_api_ms: 61310,
  modelUsage: {
    "claude-opus-5": { inputTokens: 2, outputTokens: 5339, cacheReadInputTokens: 0, cacheCreationInputTokens: 27874, costUSD: 0.412225 },
  },
};

test("usageFrom reads cost/usage off a terminal result message only", () => {
  assert.equal(usageFrom({ type: "assistant" }), null);
  assert.deepEqual(usageFrom(RESULT_SUCCESS), {
    costUsd: 0.417789,
    durationApiMs: 61310,
    modelUsage: RESULT_SUCCESS.modelUsage,
  });
});

test("usageFrom degrades to zero/empty rather than throwing on a shape it doesn't recognize", () => {
  assert.deepEqual(usageFrom({ type: "result", subtype: "error_max_turns" }), {
    costUsd: 0,
    durationApiMs: 0,
    modelUsage: {},
  });
});

test("mergeUsage sums cost/tokens across recovery attempts, per model", () => {
  const first = usageFrom(RESULT_SUCCESS);
  const second = usageFrom({
    type: "result",
    subtype: "error_max_turns",
    total_cost_usd: 0.05,
    duration_api_ms: 4000,
    modelUsage: {
      "claude-opus-5": { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.05 },
      "claude-haiku-4-5-20251001": { inputTokens: 200, outputTokens: 10, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.001 },
    },
  });

  const totals = mergeUsage(mergeUsage(undefined, first), second);
  assert.equal(totals.costUsd, 0.467789);
  assert.equal(totals.durationApiMs, 65310);
  assert.equal(totals.modelUsage["claude-opus-5"].inputTokens, 102);
  assert.equal(totals.modelUsage["claude-opus-5"].outputTokens, 5389);
  assert.ok(Math.abs(totals.modelUsage["claude-opus-5"].costUSD - 0.462225) < 1e-9);
  assert.equal(totals.modelUsage["claude-haiku-4-5-20251001"].inputTokens, 200);
});

test("mergeUsage with no addition returns the running totals unchanged", () => {
  const totals = mergeUsage({ costUsd: 1, durationApiMs: 2, modelUsage: { x: {} } }, null);
  assert.equal(totals.costUsd, 1);
});
