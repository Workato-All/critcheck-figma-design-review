/**
 * Reading run activity out of Agent SDK messages.
 *
 * The SDK forwards more than the job store used to keep. Two things matter and
 * both were being dropped on the floor:
 *
 * 1. **Subagent tool calls were already arriving, unattributed.** Per
 *    `sdk.d.ts`: "By default, only tool_use/tool_result blocks from subagents
 *    are emitted (enough for a heartbeat counter)." They carry
 *    `parent_tool_use_id`, `subagent_type` and `task_description`, so a
 *    fan-out reviewer's `figma_read_page` is distinguishable from the
 *    orchestrator's — it just took reading the fields.
 * 2. **`task_*` system messages carry a written progress line.**
 *    `task_progress.description` is the model's own statement of what a
 *    subagent is doing right now ("Reading package.json"), plus its running
 *    token/tool/duration usage. Nothing inferred from a tool name competes
 *    with that.
 *
 * Everything here is a pure read of one message, so the job store stays a thin
 * accumulator and this stays unit-testable without an SDK session. Presentation
 * lives in the plugin; these functions return data.
 *
 * The SDK is pre-1.0 and pinned (0.3.296). Every field read here is SDK surface
 * that can move on a bump, so each read degrades to null/[] rather than
 * throwing — a trace losing detail must never take a review down.
 */

const MCP_PREFIX = "mcp__";

/** `mcp__figma-critique__figma_read_page` → `figma_read_page`. */
export function plainToolName(raw) {
  const name = String(raw ?? "");
  return name.startsWith(MCP_PREFIX) ? name.split("__").pop() : name;
}

/** Which MCP server a call went to — the thing the plugin could never see. */
export function serverOf(raw) {
  const name = String(raw ?? "");
  if (!name.startsWith(MCP_PREFIX)) return "builtin";
  const parts = name.split("__"); // mcp__<server>__<tool>
  return parts.length >= 3 && parts[1] ? parts[1] : "builtin";
}

/** The nodes a Figma tool call is about to touch — evidence of what a run
 *  treats as its scope, ~30s in. This is the only scope report the reviewer
 *  gets now that the skills no longer restate it in their summaries; the plugin
 *  resolves these against the canvas selection so a run that wandered can be
 *  canceled before it costs 20 minutes. */
export function figmaNodeIds(input) {
  if (!input || typeof input !== "object") return [];
  const raw = Array.isArray(input.nodeIds)
    ? input.nodeIds
    : Array.isArray(input.scopeNodeIds)
      ? input.scopeNodeIds
      : input.nodeId ? [input.nodeId] : [];
  return raw.map((id) => String(id ?? "").trim()).filter(Boolean);
}

function clip(value, max) {
  const text = trimText(value).replace(/\s+/g, " ");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Last two path segments — enough to identify a reference file, short enough
 *  for a one-line feed entry. */
function shortPath(value) {
  const parts = trimText(value).split("/").filter(Boolean);
  return parts.slice(-2).join("/");
}

function nodeSummary(nodeIds) {
  if (!nodeIds.length) return "whole page";
  const shown = nodeIds.slice(0, 3).join(", ");
  const rest = nodeIds.length - 3;
  return `${nodeIds.length} node${nodeIds.length === 1 ? "" : "s"}: ${shown}${rest > 0 ? ` +${rest}` : ""}`;
}

/**
 * One publishable line about what a call was asked to do.
 *
 * Strictly an allowlist, and that is the whole security model of the trace: tool
 * inputs carry PRD text, Jira content, subagent prompts and draft annotation bodies,
 * none of which belongs in a view the plugin renders. An unlisted tool
 * contributes `null` rather than a best-effort serialization of its input, so a
 * new tool cannot start leaking by default — it has to be added here on purpose.
 *
 * Deliberately excluded even for listed tools: `Task.prompt` and `Skill.args`
 * (full instructions, where requirements text lives), `figma_stage_annotations`
 * bodies (the findings themselves), and the Figma `url` (long, and the scope
 * line already says what is being reviewed).
 */
export function toolDetail(tool, input) {
  if (!input || typeof input !== "object") return null;
  switch (tool) {
    case "Skill":
      return clip(input.skill, 40) || null;
    case "Read":
      return shortPath(input.file_path) || null;
    case "Glob":
      return clip(input.pattern, 60) || null;
    case "Grep":
      return clip(input.pattern, 60) || null;
    case "figma_read_page":
    case "figma_read_copy_inventory":
    case "figma_read_flow_inventory":
    case "figma_read_simplify_inventory":
    case "figma_read_state_inventory":
    case "figma_screenshot":
      return nodeSummary(figmaNodeIds(input));
    case "figma_stage_annotations": {
      const n = Array.isArray(input.annotations) ? input.annotations.length : 0;
      return `${n} annotation${n === 1 ? "" : "s"} staged`;
    }
    case "figma_diff": {
      if (trimText(input.baselineVersionId)) return `baseline ${clip(input.baselineVersionId, 24)}`;
      if (trimText(input.since)) return `since ${clip(input.since, 24)}`;
      return null;
    }
    case "Task":
    case "Agent": {
      const who = clip(input.subagent_type, 24);
      const what = clip(input.description, 60);
      return [who, what].filter(Boolean).join(": ") || null;
    }
    default:
      return null;
  }
}

/** Who made this call: the orchestrator, or one named fan-out subagent. */
function agentOf(message) {
  const parentId = message?.parent_tool_use_id ?? null;
  if (!parentId) return { parentId: null, subagentType: null, taskDescription: null };
  return {
    parentId,
    subagentType: message.subagent_type ?? null,
    taskDescription: trimText(message.task_description) || null,
  };
}

/** Every tool call in one assistant message, attributed to its agent. */
export function toolEventsFrom(message) {
  if (message?.type !== "assistant") return [];
  const blocks = message.message?.content;
  if (!Array.isArray(blocks)) return [];
  const agent = agentOf(message);
  const events = [];
  for (const block of blocks) {
    if (block?.type !== "tool_use") continue;
    const tool = plainToolName(block.name);
    events.push({
      raw: String(block.name ?? ""),
      tool,
      server: serverOf(block.name),
      toolUseId: block.id ?? null,
      detail: toolDetail(tool, block.input),
      nodeIds: figmaNodeIds(block.input),
      ...agent,
    });
  }
  return events;
}

/**
 * How each call turned out. `tool_result` blocks ride on `user` messages, which
 * the run loop ignored entirely — so a Figma call that 429'd and got retried was
 * indistinguishable from one that worked.
 *
 * The error text is clipped and kept: a failed step with no reason is only half
 * a signal. Unlike tool *inputs*, a tool's error is not a channel for
 * requirements text — but it is still truncated hard rather than passed through.
 */
export function toolResultsFrom(message) {
  if (message?.type !== "user") return [];
  const blocks = message.message?.content;
  if (!Array.isArray(blocks)) return [];
  const results = [];
  for (const block of blocks) {
    if (block?.type !== "tool_result" || !block.tool_use_id) continue;
    results.push({
      toolUseId: String(block.tool_use_id),
      ok: !block.is_error,
      error: block.is_error ? clip(resultText(block.content), 140) || "failed" : null,
      // Kept only until server.mjs matches the result to a successful staging
      // call. It is never copied into an event, log, or progress response.
      output: block.is_error ? null : resultText(block.content),
    });
  }
  return results;
}

/** Decode only the successful output shape of figma_stage_annotations. */
export function pendingAnnotationsFromToolResult(output) {
  try {
    const parsed = JSON.parse(String(output || ""));
    if (!Array.isArray(parsed?.pendingAnnotations)) return [];
    return parsed.pendingAnnotations.filter((item) =>
      item && typeof item === "object" &&
      typeof item.finding_id === "string" &&
      typeof item.node_id === "string" &&
      typeof item.message === "string" &&
      typeof item.issue_key === "string" &&
      typeof item.severity === "string" &&
      typeof item.category === "string",
    ).map((item) => ({
      finding_id: item.finding_id,
      node_id: item.node_id,
      message: item.message,
      issue_key: item.issue_key,
      severity: item.severity,
      category: item.category,
    }));
  } catch {
    return [];
  }
}

/** How many findings the stage tool returned, readable or not. */
export function stagedAnnotationsReceived(output) {
  try {
    const parsed = JSON.parse(String(output || ""));
    return Array.isArray(parsed?.pendingAnnotations) ? parsed.pendingAnnotations.length : 0;
  } catch {
    return 0;
  }
}

/** The parser above drops anything it can't read, which is how a stale MCP
 *  build (no issue_key) turned 41 staged findings into a "finished" review with
 *  nothing to add. Say so in plain words whenever findings go missing. */
export function stagingShortfallNotice(received, usable) {
  if (!(received > usable)) return null;
  const what = usable === 0
    ? `CritCheck staged ${received} finding${received === 1 ? "" : "s"} but couldn't read ${received === 1 ? "it" : "any of them"}, so nothing will be added to Figma.`
    : `${received - usable} of ${received} staged findings couldn't be read and were skipped.`;
  return `${what} The review tools are probably out of date: run \`npm run build\` and start the check again. Still stuck? See docs/troubleshooting.md.`;
}

/** tool_result content is a string or an array of blocks depending on the tool. */
function resultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => (block?.type === "text" ? block.text : ""))
    .filter(Boolean)
    .join(" ");
}

const TASK_PHASES = {
  task_started: "started",
  task_progress: "running",
  // `task_updated` carries no description or usage — only `patch.status` and an
  // end time — so it is kept for the terminal status and nothing else.
  task_updated: "status",
  task_notification: "done",
};

const TERMINAL_STATUS = new Set(["completed", "failed", "canceled", "cancelled", "error"]);

function trimText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function count(value) {
  return Number.isFinite(value) ? value : null;
}

function normaliseUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  return {
    totalTokens: count(usage.total_tokens),
    toolUses: count(usage.tool_uses),
    durationMs: count(usage.duration_ms),
  };
}

/**
 * A `task_*` system message reduced to what a progress view needs.
 *
 * Deliberately does not read `task_started.prompt`: it holds the subagent's
 * full instructions, which is where PRD text and requirement excerpts would
 * leak into a trace the plugin renders. `description` is the model's own short
 * label and is safe.
 */
export function taskUpdateFrom(message) {
  if (message?.type !== "system") return null;
  const phase = TASK_PHASES[message.subtype];
  if (!phase) return null;
  const id = message.task_id ?? message.tool_use_id ?? null;
  if (!id) return null;
  const status = trimText(message.status) || trimText(message.patch?.status) || null;
  return {
    id: String(id),
    phase,
    status,
    description: trimText(message.description),
    subagentType: message.subagent_type ?? null,
    lastTool: trimText(message.last_tool_name) || null,
    usage: normaliseUsage(message.usage),
  };
}

/** Fold one update into the job's task map. Mutates and returns `tasks`. */
export function applyTaskUpdate(tasks, update, now) {
  if (!update) return tasks;
  const prev = tasks.get(update.id) ?? {
    id: update.id,
    startedAt: now,
    endedAt: null,
    status: null,
    description: null,
    subagentType: null,
    lastTool: null,
    usage: null,
  };
  const done = update.phase === "done" || TERMINAL_STATUS.has(update.status ?? "");
  tasks.set(update.id, {
    ...prev,
    // Completion arrives with an empty description and no subagent type — it
    // must not erase the last thing the subagent said it was doing.
    description: update.description || prev.description,
    subagentType: update.subagentType ?? prev.subagentType,
    lastTool: update.lastTool ?? prev.lastTool,
    usage: update.usage ?? prev.usage,
    status: update.status ?? prev.status,
    endedAt: done ? (prev.endedAt ?? now) : prev.endedAt,
  });
  return tasks;
}

/** Task map → the wire shape, oldest first. */
export function publicTasks(tasks) {
  return [...tasks.values()]
    .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
    .map((task) => ({
      id: task.id,
      subagentType: task.subagentType,
      description: task.description,
      lastTool: task.lastTool,
      status: task.status,
      startedAt: task.startedAt,
      endedAt: task.endedAt,
      usage: task.usage,
    }));
}

/** How many events a client is shown when it doesn't pass a cursor. */
export const LEGACY_EVENT_WINDOW = 50;

/**
 * Events since a cursor, so keeping a whole run's trace doesn't mean reshipping
 * it on every 5-second poll.
 *
 * The cursor counts events ever recorded, `dropped` included, so it stays stable
 * when the buffer is trimmed from the front. A client that has fallen behind the
 * buffer is told so (`eventsGap`) and re-sent everything still held, rather than
 * silently skipping a stretch of the run.
 *
 * `since === null` means a plugin build from before cursors existed: it gets the
 * trailing window it has always got.
 */
export function eventsSince(events, dropped = 0, since = null) {
  const list = Array.isArray(events) ? events : [];
  const eventCursor = dropped + list.length;
  if (since === null || !Number.isFinite(since)) {
    return { events: list.slice(-LEGACY_EVENT_WINDOW), eventCursor, eventsGap: false };
  }
  // A cursor ahead of the truth (a restarted backend reusing ids) must not read
  // backwards off the end of the buffer.
  const from = Math.max(0, Math.min(since, eventCursor));
  const eventsGap = from < dropped;
  return {
    events: list.slice(eventsGap ? 0 : from - dropped),
    eventCursor,
    eventsGap,
  };
}

/**
 * The structured result of a finished `Task`/`Agent` call —
 * `AgentToolCompletedOutput`, which the SDK hands over instead of making us
 * parse the tool_result text. `resolvedModel` is the valuable one: it extends
 * the existing model-substitution notice down into each fan-out reviewer,
 * where a silent downgrade would otherwise read as a finished review.
 */
export function agentCompletionFrom(message) {
  if (message?.type !== "user") return null;
  const out = message.tool_use_result;
  if (!out || typeof out !== "object") return null;
  // MCP and other tools carry their own unrelated shapes under this field.
  if (!("agentType" in out) && !("resolvedModel" in out)) return null;
  return {
    agentType: out.agentType ?? null,
    status: out.status ?? null,
    resolvedModel: out.resolvedModel ?? null,
    totalTokens: count(out.totalTokens),
    totalDurationMs: count(out.totalDurationMs),
    totalToolUseCount: count(out.totalToolUseCount),
  };
}

/**
 * Cost/usage off the SDK's terminal `result` message. Both the success and
 * error variants carry it (`SDKResultSuccess`/`SDKResultError` in sdk.d.ts) —
 * a run that errors out mid-review still spent tokens, so this is read before
 * the caller decides success vs. failure, not only on the happy path.
 *
 * `modelUsage` is the per-model breakdown, which matters here specifically:
 * fan-out reviewers and the orchestrator can land on different models (see
 * `REVIEW_FALLBACK_MODEL` / model-substitution notices in server.mjs), so a
 * single total would hide which model actually drove the bill.
 */
export function usageFrom(message) {
  if (message?.type !== "result") return null;
  return {
    costUsd: typeof message.total_cost_usd === "number" ? message.total_cost_usd : 0,
    durationApiMs: typeof message.duration_api_ms === "number" ? message.duration_api_ms : 0,
    modelUsage: message.modelUsage && typeof message.modelUsage === "object" ? message.modelUsage : {},
  };
}

/** A job with no usage recorded yet — shared as the zero value, never mutated
 *  in place (mergeUsage always returns a fresh object). */
export const EMPTY_USAGE = { costUsd: 0, durationApiMs: 0, modelUsage: {} };

/**
 * Sums usage across one or more SDK sessions. A review's recovery attempts
 * (see runNext's abandoned-result loop) each open a fresh session, so a job's
 * true cost is the sum across attempts, not the last attempt alone.
 */
export function mergeUsage(totals, addition) {
  const base = totals ?? EMPTY_USAGE;
  if (!addition) return base;
  const modelUsage = { ...base.modelUsage };
  for (const [model, usage] of Object.entries(addition.modelUsage ?? {})) {
    const prev = modelUsage[model];
    modelUsage[model] = prev
      ? {
          inputTokens: (prev.inputTokens ?? 0) + (usage.inputTokens ?? 0),
          outputTokens: (prev.outputTokens ?? 0) + (usage.outputTokens ?? 0),
          cacheReadInputTokens: (prev.cacheReadInputTokens ?? 0) + (usage.cacheReadInputTokens ?? 0),
          cacheCreationInputTokens: (prev.cacheCreationInputTokens ?? 0) + (usage.cacheCreationInputTokens ?? 0),
          costUSD: (prev.costUSD ?? 0) + (usage.costUSD ?? 0),
        }
      : { ...usage };
  }
  return {
    costUsd: (base.costUsd ?? 0) + (addition.costUsd ?? 0),
    durationApiMs: (base.durationApiMs ?? 0) + (addition.durationApiMs ?? 0),
    modelUsage,
  };
}
