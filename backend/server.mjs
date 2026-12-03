import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import express from "express";
import rateLimit from "express-rate-limit";
import { loadBackendEnv } from "./env.mjs";
import { defineReviewProvider } from "./provider-contract.mjs";
import { openAIProviderConfig, runOpenAIReview } from "./providers/openai.mjs";
import { query } from "@anthropic-ai/claude-agent-sdk";
import {
  MAX_PRODUCT_RUN_BUDGET_USD,
  PROTO_MODES,
  buildReviewPrompt,
  skillsForRequest,
  validateInitialReviewRequest,
} from "./modes.mjs";
import { mcpBuildProblem, mcpBuildStatus } from "./build-freshness.mjs";
import { jobWallClockError, jobWallClockLimitMs } from "./deadline.mjs";
import { permissionDeniedError } from "./agent-config.mjs";
import { reviewQueryOptions, validatedQueryLimits } from "./review-policy.mjs";
import { claudeSessionDir } from "./file-access.mjs";
import { resolvePrdContext } from "./prd.mjs";
import { buildQuestionPrompt, validateQuestionRequest } from "./questions.mjs";
import { fileKeyFromFigmaUrl, filterResolvedFindings, filterReviewedFindings } from "./reviewed-decisions.mjs";
import { FIGMA_ENTERPRISE_VARIABLE_SCOPE, FIGMA_OAUTH_SCOPES, FigmaOAuth } from "./figma-oauth.mjs";
import {
  MAX_RECOVERY_ATTEMPTS,
  RECOVERY_NUDGE,
  abandonedJobError,
  infrastructureJobError,
  isAbandonedResult,
  isInfrastructureErrorResult,
} from "./completion.mjs";
import {
  EMPTY_USAGE,
  agentCompletionFrom,
  applyTaskUpdate,
  eventsSince,
  mergeUsage,
  pendingAnnotationsFromToolResult,
  publicTasks,
  stagedAnnotationsReceived,
  stagingShortfallNotice,
  taskUpdateFrom,
  toolEventsFrom,
  toolResultsFrom,
  usageFrom,
} from "./trace.mjs";

const here = dirname(fileURLToPath(import.meta.url));
// The repo root is the backend's parent — it holds .claude/skills and dist/.
const REPO_ROOT = resolve(here, "..");
const MCP_SERVER = join(REPO_ROOT, "dist", "index.js");

loadBackendEnv(REPO_ROOT, here);

// Reviews begin on Opus 5.5. The kernel may assign a bounded, mechanical
// subagent batch to Sonnet; see its Step 3 routing rules. Keep the primary on
// a model the org allows, and use `onNotice` below to surface a substitution
// instead of silently accepting it.
// The Agent SDK re-tries the primary at the start of every user turn, so
// falling back to Opus 4.8 during an outage isn't permanent.
const REVIEW_MODEL = process.env.REVIEW_MODEL ?? "claude-opus-5-5";
const REVIEW_PROVIDER = String(process.env.REVIEW_PROVIDER ?? "anthropic").trim().toLowerCase();
const OPENAI_CONFIG = openAIProviderConfig();
const FALLBACK_SETTING = process.env.REVIEW_FALLBACK_MODEL ?? "claude-opus-4-8";
// The SDK rejects a fallback equal to the primary ("Fallback model cannot be the
// same as the main model"), so an override that names one model twice would take
// every review down. Drop the fallback instead.
const REVIEW_FALLBACK_MODEL = FALLBACK_SETTING === REVIEW_MODEL ? null : FALLBACK_SETTING;
const ACTIVE_MODEL = REVIEW_PROVIDER === "openai" ? OPENAI_CONFIG.model : REVIEW_MODEL;

// Hard ceiling on agent turns for a single review. Deliberately generous: no
// legitimate run should reach it, but an agent that loops will still terminate.
const MAX_AGENT_TURNS = Number(process.env.MAX_AGENT_TURNS ?? 300);

// A reply is free text from the plugin that becomes the resumed session's whole
// prompt. Bound it and strip control characters so it can't smuggle terminal
// escapes or an unbounded payload into the agent turn.
const MAX_REPLY_CHARS = Number(process.env.MAX_REPLY_CHARS ?? 4000);
function sanitizePromptText(value) {
  return String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
    .trim()
    .slice(0, MAX_REPLY_CHARS);
}

const configuredProductBudgetUsd = Number(process.env.PRODUCT_RUN_BUDGET_USD);
const PRODUCT_RUN_BUDGET_USD = Number.isFinite(configuredProductBudgetUsd) && configuredProductBudgetUsd > 0
  ? Math.min(configuredProductBudgetUsd, MAX_PRODUCT_RUN_BUDGET_USD)
  : MAX_PRODUCT_RUN_BUDGET_USD;

function productBudgetForRequest(request = {}) {
  const requested = Number(request.productBudgetUsd);
  return Number.isFinite(requested) && requested > 0
    ? Math.min(requested, PRODUCT_RUN_BUDGET_USD)
    : PRODUCT_RUN_BUDGET_USD;
}

const { ANTHROPIC_API_KEY, OPENAI_API_KEY, AUTH_TOKEN, PORT = 8787 } = process.env;
const INCLUDE_ENTERPRISE_VARIABLES = /^(1|true|yes)$/i.test(process.env.FIGMA_OAUTH_INCLUDE_VARIABLES ?? "");
const FIGMA_OAUTH_TOKEN_PATH = resolve(process.env.FIGMA_OAUTH_TOKEN_PATH || join(here, ".figma-oauth-tokens.json"));
const figmaOAuth = new FigmaOAuth({
  clientId: process.env.FIGMA_OAUTH_CLIENT_ID,
  clientSecret: process.env.FIGMA_OAUTH_CLIENT_SECRET,
  redirectUri: process.env.FIGMA_OAUTH_REDIRECT_URI,
  tokenPath: FIGMA_OAUTH_TOKEN_PATH,
  scopes: INCLUDE_ENTERPRISE_VARIABLES
    ? [...FIGMA_OAUTH_SCOPES, FIGMA_ENTERPRISE_VARIABLE_SCOPE]
    : FIGMA_OAUTH_SCOPES,
});
if (!['anthropic', 'openai'].includes(REVIEW_PROVIDER)) {
  throw new Error("REVIEW_PROVIDER must be anthropic or openai");
}
if (REVIEW_PROVIDER === "anthropic" && !ANTHROPIC_API_KEY) console.error("[backend] ANTHROPIC_API_KEY not set — reviews will fail.");
if (REVIEW_PROVIDER === "openai" && !OPENAI_API_KEY) console.error("[backend] OPENAI_API_KEY not set — reviews will fail.");
if (REVIEW_PROVIDER === "openai" && !OPENAI_CONFIG.price) console.error("[backend] OpenAI token prices are not configured — reviews will fail budget checks.");
if (!figmaOAuth.configured) console.error("[backend] Figma OAuth is not configured — set the OAuth client variables before connecting.");
if (!AUTH_TOKEN) console.error("[backend] AUTH_TOKEN not set — any local process that can reach this port can run reviews.");

/** Run one headless review; the skill stages annotations during the run.
 *  request.rawPrompt (with resumeSessionId) continues an earlier session —
 *  that's how the plugin's reply box answers a finished review. */
async function runReview(
  request,
  {
    onToolEvent,
    onToolResult,
    onTaskUpdate,
    onAgentDone,
    onSessionId,
    onModel,
    onNotice,
    onUsage,
    maxBudgetUsd = productBudgetForRequest(request),
    abortController,
  } = {},
) {
  const limits = validatedQueryLimits({ maxBudgetUsd, maxTurns: MAX_AGENT_TURNS });
  let toolCalls = 0;
  let result = "";
  // The SDK saves oversized tool results under the session's own folder and the
  // model reads them back, so file access has to follow the live session id.
  let sessionId = request.resumeSessionId ?? null;
  // This is retrieved immediately before the SDK starts the child process and
  // is the only Figma credential given to that short-lived MCP process.
  const figmaAccessToken = await figmaOAuth.accessToken();
  const resolvedRequest = request.rawPrompt
    ? request
    : { ...request, prd: await resolvePrdContext(request.prd) };
  const activeModes = requestModes(resolvedRequest);
  const isFocusedSingleContext = activeModes.length === 1 &&
    ["copy_check", "flow_hierarchy_check", "simplify", "state_check", "custom_check"].includes(activeModes[0]);
  const isCanonicalCopyFlow = activeModes.length === 2 &&
    activeModes.includes("copy_check") && activeModes.includes("flow_hierarchy_check");
  const attributionChecks = activeModes.includes("pre_handoff_audit")
    ? ["copy_check", "flow_hierarchy_check", "simplify", "state_check"]
    : activeModes.filter((mode) =>
        ["copy_check", "flow_hierarchy_check", "simplify", "state_check", "custom_check"].includes(mode),
      );
  for await (const message of query({
    prompt: resolvedRequest.rawPrompt ?? buildReviewPrompt(resolvedRequest),
    options: {
      ...reviewQueryOptions({
        cwd: REPO_ROOT,
        settingSources: ["project"], // load ./.claude/skills (the review skill)
        skills: skillsForRequest(resolvedRequest),
        model: REVIEW_MODEL,
        // This is enforced by the Agent SDK while the query is running. Usage is
        // otherwise only reported on the terminal result, too late for polling
        // to prevent an overspend.
        maxBudgetUsd: limits.maxBudgetUsd,
        // A turn ceiling well above any real review (the longest observed audits
        // land far under this). maxBudgetUsd is the cost stop; this is the
        // structural backstop that keeps a looping agent from running forever.
        maxTurns: limits.maxTurns,
        ...(REVIEW_FALLBACK_MODEL ? { fallbackModel: REVIEW_FALLBACK_MODEL } : {}),
        // Explicit MCP allowlisting works even when company policy disables
        // bypassPermissions. The callback handles headless permission prompts.
        permissions: {
          readOnly: request.kind === "ask",
          disallowSubagents: isFocusedSingleContext || isCanonicalCopyFlow || activeModes.includes("custom_check"),
          activeChecks: attributionChecks,
          prdText: resolvedRequest.prd ? JSON.stringify(resolvedRequest.prd) : "",
          fileAccess: {
            repoRoot: REPO_ROOT,
            tokenPath: FIGMA_OAUTH_TOKEN_PATH,
            sessionDir: () => claudeSessionDir(REPO_ROOT, sessionId),
          },
        },
        ...(request.resumeSessionId ? { resume: request.resumeSessionId } : {}),
        ...(abortController ? { abortController } : {}),
        mcpServers: {
          "figma-critique": {
            command: "node",
            args: [MCP_SERVER],
            // Keep evidence tools available without a general tool-search
            // capability in the restricted built-in set.
            alwaysLoad: true,
            env: {
              FIGMA_OAUTH_ACCESS_TOKEN: figmaAccessToken,
              FIGMA_REVIEW_FILE_KEY: fileKeyFromFigmaUrl(request.figmaUrl),
              PATH: process.env.PATH ?? "",
            },
          },
        },
      }),
      // The same validated caps, repeated last so they are literal at the SDK
      // call and nothing composed above can replace them.
      maxBudgetUsd: limits.maxBudgetUsd,
      maxTurns: limits.maxTurns,
    },
  })) {
    if (message.type === "system") {
      if (message.subtype === "init") {
        if (message.session_id) {
          sessionId = message.session_id;
          onSessionId?.(message.session_id);
        }
        // init.model is what the SDK actually resolved, which is not necessarily
        // what we asked for — org policy substitutes silently.
        if (message.model) onModel?.(message.model);
      }
      // Non-error banners: model substitutions, hook feedback. Level "info" is
      // transcript-only chatter; anything louder belongs in the job.
      if (message.subtype === "informational" && message.level !== "info") {
        onNotice?.(message.content);
      }
      if (message.subtype === "model_refusal_fallback") {
        onNotice?.(
          `${message.original_model} refused a request — ${message.direction} to ${message.fallback_model}.`,
        );
      }
      if (message.subtype === "model_refusal_no_fallback") {
        onNotice?.(`${message.original_model} refused a request and no fallback model is configured.`);
      }
      if (message.subtype === "permission_denied") {
        throw permissionDeniedError(message);
      }
      // task_started / task_progress / task_updated / task_notification — the
      // fan-out's own account of what each reviewer is doing.
      const update = taskUpdateFrom(message);
      if (update) onTaskUpdate?.(update);
    }
    if (message.type === "assistant") {
      // Subagent tool calls arrive on this same stream, distinguished only by
      // parent_tool_use_id — see trace.mjs.
      for (const event of toolEventsFrom(message)) {
        toolCalls++;
        onToolEvent?.(event);
      }
    } else if (message.type === "user") {
      for (const result of toolResultsFrom(message)) onToolResult?.(result);
      const done = agentCompletionFrom(message);
      if (done) onAgentDone?.(done);
    } else if (message.type === "result") {
      // Read usage before deciding success vs. failure — an errored run still
      // spent tokens, and that spend must not disappear into the exception.
      onUsage?.(usageFrom(message));
      if (message.subtype === "success") {
        result = message.result;
      } else {
        throw new Error(message.subtype ?? "review failed");
      }
      break;
    }
  }
  return { result, toolCalls };
}

// Keep the job runner independent from the model SDK. Claude remains the
// default provider; additional providers implement the same callback contract.
const reviewProvider = defineReviewProvider({ id: "anthropic", run: runReview });

const openAIReviewProvider = defineReviewProvider({
  id: "openai",
  run: async (request, options = {}) => {
    const figmaAccessToken = await figmaOAuth.accessToken();
    const resolvedRequest = request.rawPrompt
      ? request
      : { ...request, prd: await resolvePrdContext(request.prd) };
    const activeModes = requestModes(resolvedRequest);
    const attributionChecks = activeModes.includes("pre_handoff_audit")
      ? ["copy_check", "flow_hierarchy_check", "simplify", "state_check"]
      : activeModes.filter((mode) => ["copy_check", "flow_hierarchy_check", "simplify", "state_check", "custom_check"].includes(mode));
    return runOpenAIReview(resolvedRequest, {
      ...options,
      repoRoot: REPO_ROOT,
      mcpServer: MCP_SERVER,
      figmaAccessToken,
      reviewFileKey: fileKeyFromFigmaUrl(request.figmaUrl),
      prompt: resolvedRequest.rawPrompt ?? buildReviewPrompt(resolvedRequest),
      readOnly: request.kind === "ask",
      activeChecks: attributionChecks,
      prdText: resolvedRequest.prd ? JSON.stringify(resolvedRequest.prd) : "",
      fileAccess: {
        repoRoot: REPO_ROOT,
        tokenPath: FIGMA_OAUTH_TOKEN_PATH,
        sessionDir: null,
      },
    }, OPENAI_CONFIG);
  },
});

const selectedReviewProvider = REVIEW_PROVIDER === "openai" ? openAIReviewProvider : reviewProvider;

// ---------------------------------------------------------------------------
// Job store — reviews run for many minutes, far longer than a plugin iframe's
// fetch should be held open, so the plugin POSTs a job and polls it. One job
// runs at a time (each spawns a full Agent SDK session); the rest queue.
// ---------------------------------------------------------------------------
const KEEP_FINISHED = 20;
// A long review makes a few hundred calls; this is a runaway backstop, not a
// display window. Each event is ~200 bytes, so a full cap costs well under 1 MB.
const MAX_EVENTS = 4000;
const jobs = new Map();
const queue = [];
let runningId = null;

function createJob(request) {
  const job = {
    id: randomUUID(),
    status: "queued", // queued | running | done | error | canceled
    request,
    createdAt: Date.now(),
    startedAt: null,
    endedAt: null,
    events: [], // { t, tool, raw, server, detail, subagentType, ok, ms }
    eventsDropped: 0, // trimmed off the front; keeps the client's cursor honest
    openCalls: new Map(), // tool_use_id -> its event, until the result lands
    toolCalls: 0,
    fanoutCalls: 0, // of those, the ones made by fan-out subagents
    failedCalls: 0,
    tasks: new Map(), // task_id -> live subagent progress, see trace.mjs
    result: null,
    partial: false, // Review completed with an evidence gap, not full visual coverage.
    error: null,
    sessionId: null, // Private provider handle: Claude session ID or OpenAI history
    model: null, // what the SDK actually ran on, per its init message
    notices: [], // { t, text } — SDK warnings worth a human's attention
    readNodeIds: [], // nodes the run has actually touched, in first-seen order
    pendingAnnotations: [], // accepted only after figma_stage_annotations succeeds; never part of events
    pageWideRead: false, // a figma_read_page that pulled the page, not a subtree
    pageWideReadBy: null, // which agent widened it — null means the orchestrator
    cancelRequestedAt: null, // Running jobs stop only at the Agent SDK's next safe point.
    deadlineAt: null, // Product runaway backstop; stricter release latency is evaluated separately.
    deadlineExceededAt: null,
    recoveries: 0, // Turns spent recovering a run that handed off to background agents.
    errorCategory: null, // Coarse cause of an error, for the plugin's run analytics.
    usage: EMPTY_USAGE, // { costUsd, durationApiMs, modelUsage } — summed across recovery attempts
    abort: new AbortController(),
  };
  jobs.set(job.id, job);
  queue.push(job.id);
  runNext();
  return job;
}

/** Mid-run SDK warnings used to go straight to the floor, which is how reviews
 *  spent a week on a substituted model with nothing in the logs. Record them on
 *  the job (the plugin shows them) and print them. */
function addNotice(job, text) {
  const notice = { t: Date.now(), text: String(text).trim() };
  if (!notice.text) return;
  // Recovery turns and replies resume the same session and re-emit init, so the
  // same warning arrives several times per job.
  if (job.notices.some((n) => n.text === notice.text)) return;
  job.notices.push(notice);
  console.warn(`[backend] job ${job.id} notice: ${notice.text}`);
}

function requestModes(request) {
  if (Array.isArray(request.modes)) return request.modes;
  return request.mode ? [request.mode] : [];
}

async function runNext() {
  if (runningId || !queue.length) return;
  const job = jobs.get(queue.shift());
  if (!job || job.status !== "queued") return runNext();
  runningId = job.id;
  job.status = "running";
  job.startedAt = Date.now();
  const wallClockLimitMs = jobWallClockLimitMs(job.request);
  job.deadlineAt = job.startedAt + wallClockLimitMs;
  const deadlineTimer = setTimeout(() => {
    if (job.endedAt || job.abort.signal.aborted) return;
    job.deadlineExceededAt = Date.now();
    job.cancelRequestedAt ??= job.deadlineExceededAt;
    job.error = jobWallClockError(wallClockLimitMs);
    job.errorCategory = "deadline";
    console.error(`[backend] job ${job.id} ${job.error}`);
    job.abort.abort();
  }, wallClockLimitMs);
  deadlineTimer.unref?.();
  console.log(
    `[backend] job ${job.id} started [${requestModes(job.request).join(", ") || "reply"}]: ${job.request.figmaUrl}`,
  );
  // Checked per job rather than once at boot: the MCP server is spawned fresh
  // for each run, so a rebuild fixes the next job without a restart.
  // No path in the notice: job notices travel in API responses, which carry no
  // local paths. The startup warning below is a log line, so it does name it.
  const buildProblem = mcpBuildProblem(mcpBuildStatus(REPO_ROOT));
  if (buildProblem) addNotice(job, buildProblem);
  const runOptions = {
    abortController: job.abort,
    onSessionId: (id) => { job.sessionId = id; },
    onModel: (model) => {
      if (job.model === model) return;
      job.model = model;
      if (model !== ACTIVE_MODEL) {
        addNotice(job, `Requested ${ACTIVE_MODEL}, but this run is on ${model}.`);
      }
    },
    onNotice: (text) => addNotice(job, text),
    onEvidenceGap: () => { job.partial = true; },
    onUsage: (usage) => { job.usage = mergeUsage(job.usage, usage); },
    onTaskUpdate: (update) => applyTaskUpdate(job.tasks, update, Date.now()),
    onToolResult: (result) => {
      const event = job.openCalls.get(result.toolUseId);
      if (!event) return; // already trimmed, or a call from before a resume
      job.openCalls.delete(result.toolUseId);
      event.ok = result.ok;
      event.ms = Math.max(0, Date.now() - event.t);
      event.error = result.error;
      if (!result.ok) job.failedCalls++;
      if (result.ok && event.tool === "figma_stage_annotations") {
        const staged = pendingAnnotationsFromToolResult(result.output);
        const shortfall = stagingShortfallNotice(stagedAnnotationsReceived(result.output), staged.length);
        if (shortfall) addNotice(job, shortfall);
        // A malformed MCP result must never look like a successful, applyable
        // review. The tool itself returns the normalized records only after
        // current-node validation, so this is safe to retain outside telemetry.
        if (!staged.length) {
          event.ok = false;
          event.error = "annotation staging returned no valid pending annotations";
          job.failedCalls++;
          return;
        }
        const byId = new Map(job.pendingAnnotations.map((item) => [item.finding_id, item]));
        for (const item of staged) byId.set(item.finding_id, item);
        const fileKey = fileKeyFromFigmaUrl(job.request.figmaUrl);
        job.pendingAnnotations = filterResolvedFindings(
          filterReviewedFindings([...byId.values()], job.request.reviewedDecisions || [], fileKey),
          job.request.resolvedFindings || [], fileKey,
        );
      }
    },
    onAgentDone: (done) => {
      // The orchestrator's model is checked at init; each fan-out reviewer runs
      // its own resolution, so a subagent can be downgraded on its own.
      if (done.resolvedModel && done.resolvedModel !== ACTIVE_MODEL) {
        addNotice(
          job,
          `A ${done.agentType ?? "fan-out"} reviewer ran on ${done.resolvedModel}, not ${ACTIVE_MODEL}.`,
        );
      }
    },
    onToolEvent: (event) => {
      const { tool, nodeIds, subagentType, parentId } = event;
      job.toolCalls++;
      if (parentId) job.fanoutCalls++;
      const stored = {
        t: Date.now(),
        tool,
        raw: event.raw,
        server: event.server,
        detail: event.detail,
        // Null for the orchestrator's own calls; the plugin reads it to stop
        // crediting fan-out work to the main agent.
        subagentType: subagentType ?? null,
        parentId: parentId ?? null,
        ok: null, // filled in when the tool_result lands
        ms: null,
        error: null,
      };
      job.events.push(stored);
      if (event.toolUseId) job.openCalls.set(event.toolUseId, stored);
      // The trace is the artifact now, so keep a whole run rather than a
      // trailing window — but still bounded, and the client is told when the
      // bound was hit so a cursor can't silently skip events.
      if (job.events.length > MAX_EVENTS) {
        const excess = job.events.length - MAX_EVENTS;
        job.events.splice(0, excess);
        job.eventsDropped += excess;
      }
      // A read with no nodeIds pulls the entire page. That's how the skill is
      // meant to map scope with figma_list_frames, but from figma_read_page it
      // means the run is ranging past a selection it was given.
      if (tool === "figma_read_page" && !nodeIds.length) {
        job.pageWideRead = true;
        job.pageWideReadBy = job.pageWideReadBy ?? subagentType ?? null;
      }
      // First-seen order matters: the plugin only needs the opening reads to
      // tell whether the run started inside the selection.
      for (const id of nodeIds) {
        if (job.readNodeIds.length >= 60 || job.readNodeIds.includes(id)) continue;
        job.readNodeIds.push(id);
      }
    },
  };
  const budgetedRunOptions = () => {
    const remaining = productBudgetForRequest(job.request) - job.usage.costUsd;
    if (remaining <= 0) {
      throw new Error(`product run reached its $${productBudgetForRequest(job.request).toFixed(2)} budget`);
    }
    return { ...runOptions, maxBudgetUsd: remaining };
  };
  try {
    let { result } = await selectedReviewProvider.run(job.request, budgetedRunOptions());
    // A run that ends by promising future work has ended itself — its
    // background sub-agents are already gone. Resume the same session and make
    // it finish in-turn rather than reporting a promise as a finished review.
    while (
      isAbandonedResult(result) &&
      job.recoveries < MAX_RECOVERY_ATTEMPTS &&
      job.sessionId &&
      !job.abort.signal.aborted
    ) {
      job.recoveries++;
      console.warn(`[backend] job ${job.id} abandoned its run — recovery ${job.recoveries}`);
      ({ result } = await selectedReviewProvider.run(
        { ...job.request, rawPrompt: RECOVERY_NUDGE, resumeSessionId: job.sessionId },
        budgetedRunOptions(),
      ));
    }
    if (job.abort.signal.aborted) {
      job.status = job.deadlineExceededAt ? "error" : "canceled";
    } else if (isInfrastructureErrorResult(result)) {
      job.status = "error";
      job.error = infrastructureJobError(result);
      job.errorCategory = "infrastructure";
      job.result = result;
    } else if (isAbandonedResult(result)) {
      job.status = "error";
      job.error = abandonedJobError(job.recoveries);
      job.errorCategory = "abandoned";
      job.result = result || null; // keep the stray text for debugging
    } else {
      job.status = "done";
      job.result = result;
    }
  } catch (err) {
    if (job.abort.signal.aborted) {
      job.status = job.deadlineExceededAt ? "error" : "canceled";
    } else {
      job.status = "error";
      job.error = String(err?.message ?? err);
      job.errorCategory = "exception";
      console.error(`[backend] job ${job.id} failed: ${job.error}`);
    }
  } finally {
    clearTimeout(deadlineTimer);
    job.endedAt = Date.now();
    const mins = Math.max(1, Math.round((job.endedAt - job.startedAt) / 60000));
    console.log(`[backend] job ${job.id} ${job.status} after ${Math.round((job.endedAt - job.startedAt) / 1000)}s / ${job.toolCalls} tool calls on ${job.model ?? "an unreported model"} ($${job.usage.costUsd.toFixed(3)})`);
    notifyDesktop(
      job.status === "done" ? `Review finished after ${mins} min — open the plugin for the summary`
      : job.status === "canceled" ? "Review canceled"
      : `Review failed after ${mins} min — check the plugin / backend logs`,
    );
    runningId = null;
    gcFinished();
    runNext();
  }
}

/**
 * A closed plugin window can't announce completion (Figma plugins stop
 * existing when closed) — but when the backend runs on the reviewer's own
 * machine, the OS can. macOS only; no-op elsewhere or with DESKTOP_NOTIFY=0.
 */
function notifyDesktop(message) {
  if (process.platform !== "darwin" || process.env.DESKTOP_NOTIFY === "0") return;
  const script = `display notification ${JSON.stringify(message)} with title "CritCheck"`;
  execFile("osascript", ["-e", script], () => {});
}

function gcFinished() {
  const finished = [...jobs.values()].filter((j) => j.endedAt).sort((a, b) => a.endedAt - b.endedAt);
  while (finished.length > KEEP_FINISHED) jobs.delete(finished.shift().id);
}

function publicJob(job, since = null) {
  const pos = job.status === "queued" ? queue.indexOf(job.id) + 1 : 0;
  const trace = eventsSince(job.events, job.eventsDropped, since);
  return {
    id: job.id,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    toolCalls: job.toolCalls,
    fanoutCalls: job.fanoutCalls,
    failedCalls: job.failedCalls,
    // Visibility for budget gating in evals — summed across recovery
    // attempts, per-model so fan-out reviewers on a different model than the
    // orchestrator don't hide in one total.
    costUsd: job.usage.costUsd,
    modelUsage: job.usage.modelUsage,
    productBudgetUsd: productBudgetForRequest(job.request),
    // What each fan-out reviewer says it is doing right now — the fan-out used
    // to render as one unchanging line for the longest stretch of a review.
    tasks: publicTasks(job.tasks),
    events: trace.events,
    eventCursor: trace.eventCursor,
    eventsGap: trace.eventsGap,
    eventsDropped: job.eventsDropped,
    result: job.result,
    partial: job.partial,
    error: job.error,
    errorCategory: job.errorCategory,
    recoveries: job.recoveries,
    model: job.model,
    provider: REVIEW_PROVIDER,
    requestedModel: REVIEW_PROVIDER === "openai" ? OPENAI_CONFIG.model : REVIEW_MODEL,
    notices: job.notices.slice(-10).map((n) => n.text),
    // Scope, reported back so the plugin can show what this run is reviewing
    // while there is still time to cancel it.
    area: job.request.area ?? null,
    scopeNodeIds: job.request.scopeNodeIds ?? [],
    readNodeIds: job.readNodeIds,
    // Finding bodies are deliberately absent from events and telemetry. They
    // become visible to the plugin only after a completed review is ready for
    // the user's explicit, local Plugin API apply action.
    pendingAnnotations: job.status === "done" && job.request.kind !== "ask"
      ? job.pendingAnnotations
      : [],
    pageWideRead: job.pageWideRead,
    pageWideReadBy: job.pageWideReadBy,
    cancelRequestedAt: job.cancelRequestedAt,
    deadlineAt: job.deadlineAt,
    deadlineExceededAt: job.deadlineExceededAt,
    mode: job.request.mode ?? null,
    modes: requestModes(job.request),
    reviewPass: job.request.reviewPass ?? null,
    kind: job.request.kind ?? "review",
    canReply: !!(job.sessionId && job.endedAt),
    ...(pos ? { queuePosition: pos } : {}),
  };
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json({ limit: "1mb" }));

// The Figma plugin's UI iframe fetches with Origin "null", so an origin check
// can't authenticate anything — the shared secret does that. Reflect only
// allowlisted origins rather than "*", so a page in some other tab can't read
// a response. ALLOWED_ORIGINS overrides it for a differently-hosted plugin.
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS ?? "null")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean),
);

// Polling is intentionally frequent (every 5 seconds) and reads only memory;
// CORS preflights likewise have no cost. Keep both out of the expensive-route
// limiter or a normal 6–12 minute review locks its own plugin UI out.
function skipCostlyRequestRateLimit(req) {
  if (req.method === "OPTIONS") return true;
  if (req.method !== "GET") return false;
  return req.path === "/health"
    || req.path === "/oauth/figma/status"
    || /^\/jobs\/[^/]+$/.test(req.path);
}

// Routes that can spend model-provider budget or Figma quota remain rate-limited.
// This is applied before auth so unauthorized floods are cheap to reject.
app.use(rateLimit({
  windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
  limit: Number(process.env.RATE_LIMIT_MAX ?? 100),
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "too many requests — slow down and retry shortly" },
  skip: skipCostlyRequestRateLimit,
}));

// Figma redirects a system browser here, not the plugin iframe. This endpoint
// is intentionally the sole unauthenticated backend route: the one-time PKCE
// state is consumed before a token exchange can happen.
app.get("/oauth/figma/callback", async (req, res) => {
  const state = String(req.query.state || "");
  if (req.query.error) {
    try { figmaOAuth.consumeState(state); } catch { /* report a generic callback failure */ }
    return res.status(400).type("html").send("<p>Figma OAuth was not completed. Return to Figma and try Connect again.</p>");
  }
  try {
    await figmaOAuth.completeAuthorization({ code: req.query.code, state });
    return res.type("html").send("<p>Figma OAuth connected. You can close this browser tab and return to CritCheck.</p>");
  } catch (error) {
    return res.status(400).type("html").send("<p>Figma OAuth could not be completed. Return to Figma and start a new connection.</p>");
  }
});

// Preflights (OPTIONS) must pass unauthenticated.
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.set({
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "content-type,x-auth-token",
    });
    res.vary("Origin");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  if (AUTH_TOKEN && req.get("x-auth-token") !== AUTH_TOKEN) {
    return res.status(401).json({ error: "unauthorized — send the backend's AUTH_TOKEN as the x-auth-token header" });
  }
  next();
});

app.get("/oauth/figma/start", (_req, res) => {
  try {
    res.json({ authorizationUrl: figmaOAuth.authorizationUrl() });
  } catch (error) {
    res.status(400).json({ error: String(error?.message ?? error) });
  }
});

app.get("/oauth/figma/status", async (_req, res) => {
  try {
    res.json(await figmaOAuth.status());
  } catch (error) {
    res.status(500).json({ error: String(error?.message ?? error) });
  }
});

app.post("/oauth/figma/disconnect", async (_req, res) => {
  try {
    res.json(await figmaOAuth.disconnect());
  } catch (error) {
    res.status(500).json({ error: String(error?.message ?? error) });
  }
});

app.get("/health", async (_req, res) => {
  res.json({
    ok: true,
    // "stale" or "missing" means dist/ doesn't match src/ — run `npm run build`.
    mcpBuild: mcpBuildStatus(REPO_ROOT),
    provider: REVIEW_PROVIDER,
    model: REVIEW_PROVIDER === "openai"
      ? { primary: OPENAI_CONFIG.model, fallback: null }
      : { primary: REVIEW_MODEL, fallback: REVIEW_FALLBACK_MODEL },
    providerConfig: REVIEW_PROVIDER === "openai"
      ? { budgetPricingConfigured: !!OPENAI_CONFIG.price }
      : {},
    productRunBudgetUsdMax: PRODUCT_RUN_BUDGET_USD,
    hasKeys: { anthropic: !!ANTHROPIC_API_KEY, openai: !!OPENAI_API_KEY, oauth: figmaOAuth.configured },
    events: { enabled: eventsEnabled },
    oauth: await figmaOAuth.status(),
    jobs: { running: runningId ? 1 : 0, queued: queue.length },
    modes: Object.entries(PROTO_MODES).map(([value, profile]) => ({ value, label: profile.label })),
  });
});

// Optional usage-event relay for the plugin's rating, resolve, reject, and run
// events. Off unless the operator sets EVENTS_URL; the plugin checks
// /health and sends nothing when it is off. The plugin UI can't call an
// events endpoint itself: its sandboxed iframe has no allow-same-origin, so
// every fetch() carries Origin: null, which many API gateways reject. This
// route makes the same call server-to-server. The endpoint and its token are
// operator configuration, never shipped in the plugin bundle.
const EVENTS_URL = String(process.env.EVENTS_URL || "").trim();
const EVENTS_TOKEN = String(process.env.EVENTS_TOKEN || "").trim();
const EVENTS_TOKEN_HEADER = String(process.env.EVENTS_TOKEN_HEADER || "authorization").trim().toLowerCase();
const eventsEnabled = !!EVENTS_URL;
app.post("/events", async (req, res) => {
  if (!eventsEnabled) return res.status(204).end();
  // A client-supplied token is never forwarded; only the operator's is.
  const { token: _ignored, ...event } = req.body || {};
  const headers = { "content-type": "application/json" };
  if (EVENTS_TOKEN) {
    headers[EVENTS_TOKEN_HEADER] = EVENTS_TOKEN_HEADER === "authorization" ? `Bearer ${EVENTS_TOKEN}` : EVENTS_TOKEN;
  }
  try {
    const upstream = await fetch(EVENTS_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(8000),
    });
    const data = await upstream.json().catch(() => ({}));
    res.status(upstream.status).json(data);
  } catch (err) {
    res.status(502).json({ error: String(err?.message ?? err) });
  }
});

// Ask about this file. This deliberately bypasses the review-mode
// validator: it is a chat-only conversation, not a seventh review profile.
app.post("/questions", (req, res) => {
  let request;
  try {
    request = validateQuestionRequest(req.body);
  } catch (err) {
    return res.status(400).json({ error: String(err?.message ?? err) });
  }
  const job = createJob({
    ...request,
    rawPrompt: buildQuestionPrompt(request),
  });
  res.status(202).json({ jobId: job.id, status: job.status, mode: job.request.mode, modes: requestModes(job.request) });
});

// Async path (what the Figma plugin uses): enqueue, then poll.
app.post("/jobs", (req, res) => {
  let request;
  try {
    request = validateInitialReviewRequest(req.body);
  } catch (err) {
    return res.status(400).json({ error: String(err?.message ?? err) });
  }
  const job = createJob(request);
  res.status(202).json({ jobId: job.id, status: job.status, mode: job.request.mode, modes: requestModes(job.request) });
});

app.get("/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "no such job" });
  const raw = req.query.since;
  const since = raw === undefined ? null : Number.parseInt(raw, 10);
  res.json(publicJob(job, Number.isFinite(since) && since >= 0 ? since : null));
});

// Continue a finished review's session — answer its question, ask for the
// held-back findings to be posted, etc. Runs as a NEW job (same polling).
app.post("/jobs/:id/reply", (req, res) => {
  const prior = jobs.get(req.params.id);
  if (!prior) return res.status(404).json({ error: "no such job" });
  if (!prior.endedAt) return res.status(409).json({ error: "job is still running — cancel it or wait" });
  if (!prior.sessionId) return res.status(409).json({ error: "this job has no session to resume" });
  const text = sanitizePromptText(req.body?.text);
  if (!text) return res.status(400).json({ error: "text is required" });
  const job = createJob({
    rawPrompt: text,
    resumeSessionId: prior.sessionId,
    figmaUrl: prior.request.figmaUrl, // kept for logs
    mode: prior.request.mode,
    modes: prior.request.modes,
    kind: prior.request.kind,
    // A reply continues the same session, so it inherits the same scope — carry
    // it forward or the plugin's scope line would blank out mid-conversation.
    area: prior.request.area,
    scopeNodeIds: prior.request.scopeNodeIds,
    additionalInstructions: prior.request.additionalInstructions,
    customCheckPrompt: prior.request.customCheckPrompt,
    reviewedDecisions: prior.request.reviewedDecisions,
    resolvedFindings: prior.request.resolvedFindings,
    productBudgetUsd: productBudgetForRequest(prior.request),
  });
  res.status(202).json({ jobId: job.id, status: job.status });
});

app.post("/jobs/:id/cancel", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "no such job" });
  if (!job.endedAt) {
    if (job.status === "queued") {
      const i = queue.indexOf(job.id);
      if (i >= 0) queue.splice(i, 1);
      job.status = "canceled";
      job.endedAt = Date.now();
    } else {
      job.cancelRequestedAt ??= Date.now();
      job.abort.abort(); // best effort — the run stops at its next step
    }
  }
  res.json(publicJob(job));
});

// Sync path (curl / scripts): blocks until the whole review is done.
app.post("/review", async (req, res) => {
  let request;
  try {
    request = validateInitialReviewRequest(req.body);
  } catch (err) {
    return res.status(400).json({ error: String(err?.message ?? err) });
  }
  try {
    const { result, toolCalls } = await selectedReviewProvider.run(request, {
      maxBudgetUsd: productBudgetForRequest(request),
    });
    res.json({ success: true, mode: request.mode, modes: request.modes, review: result, toolCalls });
  } catch (err) {
    console.error(`[backend] /review error: ${String(err?.message ?? err)}`);
    res.status(500).json({ error: String(err?.message ?? err) });
  }
});

// Loopback by default: without AUTH_TOKEN the API answers anyone who can reach
// the port, and it spends the operator's model-provider budget and Figma access.
// Binding wider (HOST=0.0.0.0, as the container does) requires AUTH_TOKEN.
const HOST = String(process.env.HOST || "127.0.0.1").trim();
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
if (!LOOPBACK_HOSTS.has(HOST) && !AUTH_TOKEN) {
  console.error(`[backend] refusing to listen on ${HOST} without AUTH_TOKEN; set AUTH_TOKEN or use HOST=127.0.0.1`);
  process.exit(1);
}
app.listen(Number(PORT), HOST, () => {
  console.log(`[backend] CritCheck review API on ${HOST}:${PORT} (repo: ${REPO_ROOT})`);
  const buildProblem = mcpBuildProblem(mcpBuildStatus(REPO_ROOT), REPO_ROOT);
  if (buildProblem) console.warn(`[backend] WARNING: ${buildProblem}`);
});
