import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { PROTO_MODES } from "./modes.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** `field` followed by whitespace — how these server fields are actually written.
 *  Plain string search so no pattern is assembled from the field name. */
function mentionsField(source, field) {
  return source.split(field).slice(1).some((rest) => /^\s/.test(rest));
}

const requireFromHere = createRequire(import.meta.url);

test("Figma UI exposes every backend mode and sends a selected check list", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  for (const [value, profile] of Object.entries(PROTO_MODES)) {
    assert.ok(
      html.includes(`value="${value}"`) || html.includes(`value='${value}'`),
      `missing plugin mode value: ${value}`,
    );
    assert.ok(html.includes(profile.label), `missing plugin label: ${profile.label}`);
  }
  assert.doesNotMatch(html, /design_system_check/);
  assert.doesNotMatch(html, />Design system check</);
  assert.match(html, /name=["']modes["']/);
  assert.match(html, /modes:\s*modes/);
  assert.match(html, /scopeNodeIds/);
  assert.match(html, /state\.selection\.map\(function \(item\) \{ return item\.id; \}\)/);
  assert.match(html, /function changeModeSelection\(/);
  assert.match(html, /MAX_FOCUSED_MODE_COUNT\s*=\s*3/);
  assert.match(html, /PRE_HANDOFF_AUDIT_MODE/);
  assert.match(html, /\$\(["']runBtn["']\)\.disabled\s*=\s*!active\.length\s*\|\|\s*!severity\.length/);
  assert.match(html, /\.mode-card > input:checked \+ \.mode-copy/);
  assert.doesNotMatch(html, /\.mode-copy::after/);
  assert.doesNotMatch(html, /class=["']aspect["']/);
});

test("Figma UI keeps the default path short while preserving pre-run review options", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  assert.match(html, /<fieldset id=["']reviewOptions["']>/);
  assert.match(html, /<legend>Review options/);
  assert.match(html, /name=["']severity["']/);
  assert.match(html, /value=["']blocker["'][^>]*checked/);
  assert.match(html, /value=["']high["'][^>]*checked/);
  assert.match(html, /value=["']medium["'][^>]*checked/);
  assert.match(html, /value=["']nitpick["'][^>]*checked/);
  assert.match(html, /function selectedSeverityLevels\(/);
  assert.match(html, /Stops handoff or causes a serious failure/);
  assert.match(html, /Worth fixing, but work can continue/);
  assert.match(html, /meta\.textContent = "Run · " \+ historyTimestamp/);
  assert.doesNotMatch(html, /id=["']deltaOnly["']/);
  assert.doesNotMatch(html, /id=["']baseline["']/);
  assert.doesNotMatch(html, /Review unresolved findings from a previous check/);
  assert.doesNotMatch(html, /All priorities · First check/);
  assert.doesNotMatch(html, /Follow-up check\s*:/);
  assert.match(html, /levels:\s*selectedSeverityLevels\(\)/);
  assert.match(html, /id=["']prd["'][^>]*placeholder=["'][^"']*(requirements|ticket key)/);
  assert.match(html, /if \(!\(state\.fileKey\s*\|\|\s*state\.fileUrl\)\)\s*showPanel\(["']settings["']\)/);
  assert.ok(
    html.indexOf('legend>Scope</legend>') < html.indexOf('legend>Check</legend>') &&
      html.indexOf('legend>Check</legend>') < html.indexOf('id="runBtn"'),
    "the default flow should read Scope → Check → Run",
  );
});

test("review summaries unwrap text fences before Markdown rendering", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const start = html.indexOf("function renderMarkdown(md) {");
  const end = html.indexOf("\nfunction finishRun(job)", start);
  assert.ok(start >= 0 && end > start, "renderMarkdown function should be extractable");
  // renderMarkdown lives inside ui.html, which Figma requires to be a single
  // self-contained file — there is nothing to import, so the test compiles the
  // slice it just read off disk. First-party source, no external input.
  const renderMarkdown = new Function(`${html.slice(start, end)}\nreturn renderMarkdown;`)();
  const rendered = renderMarkdown(
    "**Competing actions**\n\n```text\nCurrent complexity: Two exit controls are visible.\n```",
  );
  assert.doesNotMatch(rendered, /```/);
  assert.match(rendered, /<strong>Competing actions<\/strong>/);
  assert.match(rendered, /Current complexity: Two exit controls are visible\./);
});

test("canvas selection defaults scope to current selection while keeping whole-page override", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const renderSelection = html.slice(html.indexOf("function renderSelection()"), html.indexOf("function syncCustomAreaVisibility()"));
  assert.match(renderSelection, /if \(names\.length\) \{[\s\S]*scopeSelection["']\)\.checked = true/);
  assert.match(renderSelection, /else if \(\$\(["']scopeSelection["']\)\.checked\)[\s\S]*value=page/);
  assert.match(html, /function syncCustomAreaVisibility\(source\)/);
  assert.match(html, /el\.onchange = function \(\) \{[\s\S]*syncCustomAreaVisibility\(\)/);
});

test("Figma UI deletes only Design Check annotations from the current page", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");
  assert.match(html, /id=["']deleteAnnotationsListBtn["']/);
  // Delete lives with the list it acts on, not scattered across three panels.
  assert.doesNotMatch(html, /deleteAnnotationsFormBtn|deleteAnnotationsResultBtn/);
  assert.match(html, /type:\s*["']delete-design-check-annotations["']/);
  assert.match(html, /Other annotations will remain/);
  assert.match(code, /function deleteDesignCheckAnnotationsOnCurrentPage\(/);
  assert.match(code, /findingIdFromAnnotation\(annotation\)/);
  assert.match(code, /figma\.currentPage\.findAll/);
  assert.doesNotMatch(html, /\/(preview|cleanup)-annotations/);
});

test("Figma UI posts staged annotations automatically in Design Mode", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");
  const manifest = JSON.parse(await readFile(resolve(here, "../figma-plugin/manifest.json"), "utf8"));

  assert.match(html, /Connect Figma OAuth app/);
  assert.match(html, /ready to add to this Figma file/);
  assert.match(html, /function renderPendingAnnotations\(/);
  assert.match(html, /type:\s*["']apply-annotations["']/);
  assert.match(html, /applyPendingAnnotations\(\);/);
  assert.match(html, /annState\.index\[item\.finding_id\] = \{[\s\S]*severity: item\.severity/);
  assert.match(html, /pendingAnnotations/);

  assert.deepEqual(manifest.editorType, ["figma"]);
  assert.equal(manifest.enablePrivatePluginApi, true);
  assert.doesNotMatch(code, /figma\.editorType !== "dev"/);
  assert.match(code, /if \(!figma\.annotations\)/);
  assert.match(code, /node\.annotations = next/);
  assert.match(code, /(?:CritCheck|Design Check) ID:/);
  assert.match(code, /findingIdFromAnnotation/);
  assert.match(code, /ANNOTATABLE_NODE_TYPES\.has\(node\.type\)/);
  assert.match(code, /getAnnotationCategoriesAsync/);
  assert.match(code, /reanchored/);
});

test("Figma OAuth connection becomes Ready without pressing Test connection", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const start = html.indexOf("function checkHealth() {");
  const end = html.indexOf("// ---------- building the request ----------", start);
  assert.ok(start >= 0 && end > start);
  const elements = new Map();
  const $ = (id) => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, textContent: "", disabled: false, className: "",
      appendChild(child) { this.child = child; },
    });
    return elements.get(id);
  };
  const timers = new Map();
  let timerId = 0;
  const setTimer = (fn) => { const id = ++timerId; timers.set(id, fn); return id; };
  const clearTimer = (id) => { timers.delete(id); };
  let statusReads = 0;
  const api = async (path) => {
    if (path === "/oauth/figma/start") return { authorizationUrl: "https://www.figma.com/oauth" };
    if (path === "/oauth/figma/status") return { connected: ++statusReads >= 2 };
    if (path === "/health") return { hasKeys: { anthropic: true, oauth: true }, oauth: { configured: true, connected: true } };
    throw new Error("Unexpected endpoint: " + path);
  };
  const { connectFigmaOAuth } = new Function(
    "api", "$", "window", "document", "setTimeout", "clearTimeout", "saveSettings", "showPanel", "state",
    html.slice(start, end) + "\nreturn { connectFigmaOAuth };",
  )(api, $, { open: () => null }, { createElement: () => ({}) }, setTimer, clearTimer,
    () => {}, () => {}, { fileKey: "File123" });

  await connectFigmaOAuth();
  assert.match($("connText").textContent, /Waiting for Figma OAuth/);
  for (let i = 0; i < 2; i += 1) {
    const [id, poll] = timers.entries().next().value;
    timers.delete(id);
    await poll();
  }
  assert.equal(statusReads, 2);
  assert.equal($("connText").textContent, "Ready");
  assert.equal($("oauthStatus").textContent, "Connected to Figma OAuth.");
  assert.equal(timers.size, 0, "polling stops after the connection succeeds");
});

test("Figma UI supports persistent Ask conversations and follow-up replies", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  assert.match(html, /role=["']tablist["']/);
  assert.doesNotMatch(html, /<legend>Ask about this scope<\/legend>/);
  assert.match(html, /function showFormTab\(/);
  assert.match(html, /id=["']askQuestionText["']/);
  assert.match(html, /id=["']askTabBtn["']/);
  assert.match(html, /api\(["']\/questions["']/);
  assert.match(html, /ask_about_this_file/);
  assert.match(html, /id=["']runDestination["']/);
  assert.match(html, /id=["']followupToast["']/);
  assert.match(html, /function showFollowupToast\(/);
  assert.doesNotMatch(html, /followup-status/);
  assert.match(html, /Question sent/);
  assert.match(html, /Answer ready/);
  assert.match(html, /View answer/);
  assert.match(html, /Your question is sent to CritCheck to answer using this Figma file\./);
  assert.match(html, /Question waiting to start/);
  assert.match(html, /Processing question/);
  assert.match(html, /Answer from this Figma file/);
  assert.match(html, /function jumpToFollowupAnswer\(\)[\s\S]*showFormTab\("annotations"\)[\s\S]*\$\("reviewCard"\)\.scrollIntoView/);
  assert.match(html, /showReviewCard\(questionJob \? "Question canceled" : "Review canceled"\)/);
  assert.match(html, /questionJob \? "Question canceled after " : "Canceled after "/);
  assert.match(html, /showReviewCard\(questionJob \? "Question failed" : "Review failed"\)/);
  assert.match(html, /questionJob \? "Question failed — see plugin for details" : "CritCheck failed — see plugin for details"/);
  assert.match(html, /isQuestion \? "Cancel question" : "Cancel review"/);
  assert.match(html, /function renderConversation\(/);
  assert.match(html, /figma_qa:\s*["']ask_about_this_file["']/, "old saved Ask threads must migrate");
  assert.match(html, /body\.scopeNodeIds = state\.selection\.map/, "Ask must send authoritative selected nodes");
  assert.match(html, /function saveCurrentJob\(/);
  assert.match(html, /thread:\s*thread/);
  assert.match(html, /appendThread\(["']assistant["'],\s*job\.result/);
  assert.match(html, /saveCurrentJob\(job\.id,\s*modes,\s*job\.mode\)/);
  assert.match(html, /id=["']replyBtn["']/);
  assert.match(html, /id="questionTabPanel"[\s\S]*<legend>Scope<\/legend>[\s\S]*id="askQuestionText"/);
  assert.match(html, /questionStatus\.setAttribute\("role", "status"\)/);
  assert.match(html, /status\.textContent = "Type a question about this finding first\."/);
  assert.match(html, /status\.textContent = "Couldn't send the question: " \+ e\.message/);
});

test("Ask submits its own scope and preserves a failed question", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const scopeFunctions = html.slice(html.indexOf("function selectedScope("), html.indexOf("function buildRequest()"));
  const submitFunction = html.slice(html.indexOf("function startQuestion("), html.indexOf("// ---------- CritCheck annotation deletion ----------"));
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, {
      value: "", textContent: "", disabled: false, style: {},
      classList: { add() {}, remove() {} }, setAttribute() {},
    });
    return elements.get(id);
  };
  const scopes = { scope: "custom", askScope: "selection" };
  const document = {
    querySelector: selector => ({ value: scopes[selector.includes("askScope") ? "askScope" : "scope"] }),
  };
  const state = { pageName: "Settings", selection: [{ id: "12:34", name: "Login", type: "FRAME" }] };
  const requests = [];
  let apiError = null;
  const api = async (path, options) => {
    assert.equal(path, "/questions");
    if (apiError) throw new Error(apiError);
    requests.push(options.body);
    return { jobId: "ask-" + requests.length };
  };
  const events = [];
  const scopeTypeOf = new Function(
    `${html.match(/function scopeTypeOf\(body\) \{[\s\S]*?\n\}/)[0]}\nreturn scopeTypeOf;`,
  )();
  const startQuestion = new Function(
    "$", "document", "state", "selectionSection", "selectionNoun", "buildFigmaUrl", "api",
    "resetThread", "appendThread", "saveCurrentJob", "attachToJob", "sendRunEvent", "scopeTypeOf",
    scopeFunctions + submitFunction + "\nreturn startQuestion;",
  )($, document, state, () => null, () => "frame", () => "https://www.figma.com/design/File123/Test",
    api, () => {}, () => {}, () => {}, () => {},
    (event, fields, details) => events.push({ event, fields, details }), scopeTypeOf);
  $("customArea").value = "Design check area";
  $("askQuestionText").value = "Explain this selection";
  await startQuestion();
  assert.deepEqual(requests[0].scopeNodeIds, ["12:34"]);
  assert.match(requests[0].area, /only this frame.*Login/);
  assert.equal($("askQuestionText").value, "");
  // One analytics row per question, scoped but never carrying the question.
  assert.equal(events.length, 1);
  assert.equal(events[0].event, "question_asked");
  assert.equal(events[0].fields.review_id, "ask-1");
  assert.equal(events[0].fields.scope_type, "selection");
  assert.doesNotMatch(JSON.stringify(events[0]), /Explain this selection/);

  scopes.askScope = "custom";
  $("askQuestionText").value = "Explain this area";
  await startQuestion();
  assert.equal(requests.length, 1, "a missing custom area must not fall back to whole page");
  assert.equal($("askQuestionError").textContent, "Describe the area to use.");
  $("askCustomArea").value = "Ask tab area";
  await startQuestion();
  assert.equal(requests[1].area, 'Ask tab area (on page "Settings")');
  assert.equal(requests[1].scopeNodeIds, undefined);

  scopes.askScope = "page";
  $("askQuestionText").value = "Whole page question";
  await startQuestion();
  assert.equal(requests[2].area, 'the whole page "Settings"');
  assert.equal(requests[2].scopeNodeIds, undefined);
  apiError = "Backend unavailable";
  $("askQuestionText").value = "Keep this question";
  await startQuestion();
  assert.equal($("askQuestionText").value, "Keep this question");
  assert.equal($("askQuestionError").textContent, "Couldn't ask this file: Backend unavailable");
  assert.equal($("askTabBtn").disabled, false);
});

test("Figma UI keeps a per-file history of completed feedback conversations", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");
  assert.match(html, /id=["']historyTab["'][^>]*>History<\/button>/);
  assert.match(html, /id=["']findingsTopTab["'][^>]*>Findings/);
  assert.match(html, /id=["']historyPanel["']/);
  assert.match(html, /function persistHistory\(/);
  assert.match(html, /function openHistoryEntry\(/);
  assert.match(html, /function lastJobHistoryEntry\(/);
  assert.match(html, /#findingsTabs\s*\{\s*margin-bottom:\s*4px/);
  assert.match(html, /function showSavedConversation\(status, tabName, savedThread\)[\s\S]*if \(!activeRun\) showRunBanner\(false\)/);
  assert.match(html, /function openHistoryEntry\(entryId\)[\s\S]*if \(!activeRun\) \{[\s\S]*poll\.jobId = null;/);
  assert.match(html, /Saved to History/);
  assert.match(html, /type:\s*["']save-history["']/);
  assert.match(code, /REVIEW_HISTORY_KEY/);
  assert.match(code, /case ["']save-history["']/);
  assert.match(code, /history-save-error/);
  assert.match(code, /HISTORY_LIMIT/);
});

test("a running job reports its scope early enough to be canceled", async () => {
  const server = await readFile(resolve(here, "server.mjs"), "utf8");
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");

  // The skill only states its scope in the final summary, which lands after the
  // annotations — so the job carries the requested scope plus what it actually read.
  for (const field of ["area:", "scopeNodeIds:", "readNodeIds:", "pageWideRead:"]) {
    assert.ok(mentionsField(server, field), field);
  }
  // Tool events now arrive pre-attributed (trace.mjs reads parent_tool_use_id),
  // so a fan-out reviewer's page-wide read is no longer credited to the
  // orchestrator.
  assert.match(server, /for \(const event of toolEventsFrom\(message\)\)/);
  assert.match(server, /onToolEvent\?\.\(event\)/);
  assert.match(server, /tool === "figma_read_page" && !nodeIds\.length/);
  assert.match(server, /pageWideReadBy:\s/);
  // A reply resumes the same session, so it must keep the same scope line.
  assert.match(server, /area: prior\.request\.area/);

  // Shown at t=0 from what the plugin sent, not on the first poll.
  assert.match(html, /function attachToJob\(jobId, area, options\)/);
  assert.match(html, /attachToJob\(r\.jobId, body\.area\)/);
  assert.match(html, /renderScope\(area\)/);
  // Drift is resolved on the canvas thread: reads are usually the selection's
  // children, whose ids never match the selected node's id.
  assert.match(html, /type:\s*["']check-scope["']/);
  assert.match(code, /case ["']check-scope["']/);
  assert.match(code, /getNodeByIdAsync/);
  // Containment walks the whole ancestor chain: a section scope reads frames,
  // a frame scope reads layers, and neither is drift.
  assert.match(code, /ancestorIds\(node\)\.some\(\(ancestorId\) => scope\.has\(ancestorId\)\)/);
  assert.match(code, /type:\s*["']scope-check["']/);
});

test("the fan-out reports each reviewer's own progress instead of one flat line", async () => {
  const server = await readFile(resolve(here, "server.mjs"), "utf8");
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");

  // The SDK already forwards subagent activity; the job store has to keep it.
  assert.match(server, /tasks: publicTasks\(job\.tasks\)/);
  assert.match(server, /onTaskUpdate: \(update\) => applyTaskUpdate\(job\.tasks, update/);
  assert.match(server, /fanoutCalls/);
  // A subagent resolves its own model, so it can be downgraded on its own.
  assert.match(server, /onAgentDone/);
  assert.match(server, /done\.resolvedModel !== ACTIVE_MODEL/);

  assert.match(html, /function renderReviewers\(/);
  assert.match(html, /id=["']reviewers["']/);
  // The live line is the model's own description, not a mapped tool name.
  assert.match(html, /task\.description \|\|/);
  assert.match(html, /reviewers-label/);
  assert.match(html, /tasks\.length === 1 \? " reviewer" : " reviewers"/);
  // Orchestrator and reviewer calls must not collapse into one counted line.
  assert.match(html, /last\.label === label && last\.by === by/);
  assert.match(html, /job\.fanoutCalls/);
  assert.match(html, /job\.pageWideReadBy/);
});

test("the trace is kept for a whole run and polled by cursor, not resent", async () => {
  const server = await readFile(resolve(here, "server.mjs"), "utf8");
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");

  // Events are the artifact now, so the job keeps a run rather than a window —
  // and reports what it dropped so a cursor can't skip a stretch in silence.
  assert.match(server, /MAX_EVENTS/);
  assert.match(server, /job\.eventsDropped \+= excess/);
  assert.match(server, /eventsSince\(job\.events, job\.eventsDropped, since\)/);
  assert.match(server, /req\.query\.since/);
  for (const field of ["eventCursor:", "eventsGap:", "eventsDropped:", "failedCalls:"]) {
    assert.ok(mentionsField(server, field), field);
  }
  // A tool's outcome comes from its tool_result, matched by tool_use_id.
  assert.match(server, /onToolResult/);
  assert.match(server, /job\.openCalls\.get\(result\.toolUseId\)/);
  assert.match(server, /detail: event\.detail/);

  // The plugin accumulates instead of re-rendering whatever the last poll held.
  assert.match(html, /\?since=" \+ poll\.cursor/);
  assert.match(html, /function mergeEvents\(/);
  assert.match(html, /poll\.events = poll\.events\.concat\(incoming\)/);
  assert.match(html, /if \(job\.eventsGap\)/);
  assert.match(html, /job\.failedCalls/);
  assert.match(html, /l\.detail/);
  // A truncated trace has to say so rather than reading as a fresh run.
  assert.match(html, /earlier steps not shown/);
});

/** Load code.js with a fake Figma tree and hand back its internals. */
async function loadPluginCode(selectionOf) {
  const node = (id, name, type, children = []) => {
    const n = { id, name, type, children, parent: null };
    for (const c of children) c.parent = n;
    return n;
  };
  const frames = ["1", "2", "MCP Page", "Spec", "If no assets found", "Not selected"]
    .map((name, i) => node(`1:${i + 1}`, name, "FRAME"));
  frames[0].children = [node("9:1", "Add tools button", "INSTANCE")];
  frames[0].children[0].parent = frames[0];
  const settingsFrame = node("2:1", "User access", "FRAME");
  const sectionA = node("140:4428", "Creating an MCP server", "SECTION", frames);
  const sectionB = node("328:19887", "Settings", "SECTION", [settingsFrame]);
  const loose = node("3:1", "Loose frame", "FRAME");
  const page = node("1:250", "Core flows", "PAGE", [sectionA, sectionB, loose]);
  const tree = { frames, settingsFrame, sectionA, sectionB, loose };

  const figmaStub = {
    showUI() {}, on() {}, notify() {},
    ui: { postMessage() {}, resize() {} },
    clientStorage: { getAsync: async () => null, setAsync: async () => {} },
    root: { name: "file", getPluginData: () => "", setPluginData() {} },
    get currentPage() { return { ...page, selection: selectionOf(tree) }; },
    getNodeByIdAsync: async () => null,
  };
  // code.js reads `figma` as a free variable at call time, so swapping the stub
  // per test is enough — the module itself is required once, not re-evaluated.
  global.figma = figmaStub;
  global.__html__ = "";
  const api = requireFromHere("../figma-plugin/code.js");
  return { ...api, tree };
}

test("the canvas selection scopes to the frames picked, not their parent section", async () => {
  // Five frames inside a section must not read as "the whole section" — that
  // roll-up made a five-frame pick indistinguishable from a 38-frame one.
  const { selectionSummary, tree } = await loadPluginCode((t) => t.frames.slice(0, 5));
  const picked = selectionSummary();
  assert.deepEqual(picked.map((p) => p.id), ["1:1", "1:2", "1:3", "1:4", "1:5"]);
  assert.ok(picked.every((p) => p.section === "Creating an MCP server"));
  assert.ok(picked.every((p) => p.type === "FRAME"));
  assert.equal(tree.sectionA.children.length, 6, "one frame stays out of scope");
});

test("selection resolution handles sections, nested layers, and overlap", async () => {
  const whole = await loadPluginCode((t) => [t.sectionA]);
  assert.deepEqual(whole.selectionSummary(), [
    { id: "140:4428", name: "Creating an MCP server", type: "SECTION", section: null },
  ]);

  // A layer inside a frame resolves to that frame — a lone instance is not a
  // reviewable unit, but it must not widen to the section either.
  const layer = await loadPluginCode((t) => [t.frames[0].children[0]]);
  assert.deepEqual(layer.selectionSummary().map((p) => p.id), ["1:1"]);

  // Section plus something inside it is one scope, not two.
  const overlap = await loadPluginCode((t) => [t.sectionA, t.frames[0]]);
  assert.deepEqual(overlap.selectionSummary().map((p) => p.id), ["140:4428"]);

  // Frames from different sections keep both, with no shared section name.
  const mixed = await loadPluginCode((t) => [t.frames[0], t.settingsFrame]);
  assert.deepEqual(mixed.selectionSummary().map((p) => p.section), [
    "Creating an MCP server",
    "Settings",
  ]);

  const onPage = await loadPluginCode((t) => [t.loose]);
  assert.deepEqual(onPage.selectionSummary(), [
    { id: "3:1", name: "Loose frame", type: "FRAME", section: null },
  ]);
});

test("batch deletion preserves human annotations and removes only Design Check metadata", async () => {
  const { deleteDesignCheckAnnotationsOnCurrentPage } = await loadPluginCode(() => []);
  const node = {
    id: "1:99",
    name: "Review target",
    type: "FRAME",
    annotations: [
      { labelMarkdown: "Human annotation", categoryId: "human" },
      { labelMarkdown: "## Design Check\nFix this\n\n`Design Check ID: dc-abc`" },
      { labelMarkdown: "## Design Check\nFix that\n\n`Design Check ID: dc-def`", categoryId: "general" },
    ],
  };
  global.figma.annotations = {};
  Object.defineProperty(global.figma, "currentPage", {
    configurable: true,
    value: { findAll: () => [node] },
  });

  const result = await deleteDesignCheckAnnotationsOnCurrentPage();
  assert.equal(result.deleted, 2);
  assert.deepEqual(result.failed, []);
  assert.deepEqual(node.annotations, [{ labelMarkdown: "Human annotation", categoryId: "human" }]);
});

test("every Design Check finding lands in one Design Check annotation category", async () => {
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");

  assert.match(code, /DESIGN_CHECK_CATEGORY_LABEL\s*=\s*["']CritCheck["']/);
  assert.match(code, /async function ensureDesignCheckCategoryId\(/);
  assert.match(code, /addAnnotationCategoryAsync\(\{/);
  assert.match(code, /if \(designCheckCategoryId\) replacement\.categoryId = designCheckCategoryId;/);
  // The per-check label mapping is gone: it made the category mean different
  // things in different files, and silently produced uncategorized
  // annotations in a file missing the built-in label.
  assert.doesNotMatch(code, /CATEGORY_LABELS/);
  assert.doesNotMatch(code, /function annotationCategoryId\(/);
});

test("the plugin reads its annotations back off the canvas, keyed by finding id", async () => {
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");
  const { annotationBodyText } = requireFromHere("../figma-plugin/code.js");

  assert.match(code, /async function designCheckAnnotationsOnCurrentPage\(/);
  assert.match(code, /case "list-annotations":/);
  // Ours-vs-theirs is decided by the id marker, not the category — a designer
  // can recategorize by hand and it is still a Design Check annotation.
  assert.match(code, /const findingId = findingIdFromAnnotation\(annotation\);\s*\n\s*if \(!findingId\) continue;/);

  assert.equal(
    annotationBodyText({ labelMarkdown: "## Design Check\nButton label repeats the heading.\n\n`Design Check ID: dc-abc123`" }),
    "Button label repeats the heading.",
  );
  assert.equal(
    annotationBodyText({ labelMarkdown: "## Design Check\n[Medium-Priority] Tool counts conflict.\n\n`Design Check ID: dc-legacy`" }),
    "Tool counts conflict.",
  );
  // A human annotation carries no marker and no heading; its text survives whole.
  assert.equal(annotationBodyText({ label: "Check this spacing" }), "Check this spacing");
  assert.equal(annotationBodyText({}), "");
});

test("the annotations panel lists findings, jumps to them, and collects feedback", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");

  // A third tab, reachable from the result panel once annotations are posted.
  assert.match(html, /id=["']annotationsTab["']/);
  assert.match(html, /id=["']annotationsTabPanel["']/);
  assert.match(html, /id=["']reviewCard["']/);

  // Clicking a row selects the node and zooms to it.
  assert.match(html, /type:\s*["']focus-annotation["']/);
  assert.match(code, /case "focus-annotation":/);
  assert.match(code, /figma\.currentPage\.selection = \[node\];\s*\n\s*figma\.viewport\.scrollAndZoomIntoView\(\[node\]\);/);
  assert.match(code, /MAX_ANNOTATION_FOCUS_ZOOM\s*=\s*1/);
  assert.match(code, /figma\.viewport\.zoom = Math\.min\(figma\.viewport\.zoom, MAX_ANNOTATION_FOCUS_ZOOM\)/);
  assert.match(code, /function nodeIsOnCurrentPage\(/);

  // Ratings are local for now, but shaped for the endpoint they will POST to.
  assert.match(html, /type:\s*["']save-annotation-feedback["']/);
  assert.match(code, /case "save-annotation-feedback":/);
  for (const field of ["finding_id", "job_id", "rating", "note", "file_key", "rated_at"]) {
    assert.ok(mentionsField(html, `${field}:`), `feedback payload is missing ${field}`);
  }

  // A follow-up resumes the review that raised the finding when it still
  // exists, and degrades to a fresh scoped ask when it does not.
  assert.match(html, /function askAboutAnnotation\(/);
  assert.match(html, /\/reply["'],\s*\{ method: ["']POST["']/);
  assert.match(html, /if \(e\.status !== 404 && e\.status !== 409\) throw e;\s*\n\s*return freshAsk\(\);/);
  assert.match(html, /scopeNodeIds: \[item\.node_id\]/);
});

test("resolving a finding keeps the record the file cannot carry", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");

  // Icon-only controls carry no text, so each needs a hover tooltip and an
  // aria-label that says what it does.
  assert.match(html, /resolve\.appendChild\(icon\("resolve"\)\)/);
  assert.match(html, /setActionTooltip\(resolve, "Resolve"\)/);
  assert.match(html, /resolve\.setAttribute\("aria-label"/);
  assert.match(html, /\["helpful", "thumbUp"/);
  assert.match(html, /\["not_helpful", "thumbDown"/);
  assert.match(html, /btn\.setAttribute\("aria-pressed", on \? "true" : "false"\)/);
  // Resolve sits on the row, physically separate from the thumbs in the
  // expanded detail, so a mis-aimed thumb click cannot delete an annotation.
  assert.match(html, /\.ann-rowwrap \{ display: flex;/);
  assert.match(html, /type:\s*["']resolve-annotation["']/);
  assert.match(html, /type:\s*["']unresolve-annotation["']/);
  assert.match(code, /async function resolveDesignCheckAnnotation\(/);
  assert.match(code, /async function unresolveDesignCheckFinding\(/);

  // The record must be self-describing: readable without the annotation, the
  // Figma file, or the review that raised it.
  const body = code.slice(code.indexOf("async function resolveDesignCheckAnnotation("));
  for (const field of ["finding_id", "message", "node_name", "job_id", "check", "severity", "rating", "note", "resolved_at"]) {
    assert.ok(mentionsField(body, `${field}:`), `resolved record is missing ${field}`);
  }
  // The message comes off the canvas, not from the UI's copy of it — the
  // designer may have edited the annotation since the list was read.
  assert.match(code, /message: annotationBodyText\(existing\[at\]\)/);

  // Order is the correctness property: store, THEN delete. Writing second
  // means a build without plugin storage destroys the finding and keeps
  // nothing, which is the one outcome this feature exists to prevent.
  const storeAt = code.indexOf("await figma.clientStorage.setAsync(RESOLVED_KEY, log)");
  const deleteAt = code.indexOf("node.annotations = existing.filter((_, i) => i !== at)");
  assert.ok(storeAt > 0 && deleteAt > 0, "resolve should both store a record and delete the annotation");
  assert.ok(storeAt < deleteAt, "the resolved record must be stored before the annotation is deleted");
  // storageSet() swallows failures, so resolve must not use it for the record.
  assert.doesNotMatch(body.slice(0, body.indexOf("async function unresolveDesignCheckFinding")), /storageSet\(RESOLVED_KEY/);

  // Undo restores the same finding id, so a later re-run still matches it.
  assert.match(code, /finding_id: record\.finding_id,\s*\n\s*node_id: record\.node_id,\s*\n\s*message: record\.message,/);
});

test("a staged review can be escalated to post the levels it held back", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const { PROTO_MODES: _modes } = await import("./modes.mjs");

  assert.match(html, /id=["']postMoreRow["']/);
  assert.match(html, /id=["']postMoreLevels["']/);
  assert.match(html, /function postMoreFindings\(/);
  assert.match(html, /function renderPostMore\(/);

  // The escalation reply must reuse the select's own strings verbatim: the
  // backend turns `levels` into the prose line "Requested severity levels: X."
  // (backend/modes.mjs), so novel wording asks for something unrecognised.
  const ladder = html.slice(html.indexOf("var LEVEL_LADDER = ["), html.indexOf("var LEVEL_LABELS"));
  for (const value of [
    "Blockers only",
    "Blockers and High-Priority",
    "Blockers, High-Priority and Medium-Priority",
    "all four levels including nitpicks",
  ]) {
    assert.ok(ladder.includes(`"${value}"`), `ladder is missing the levels value: ${value}`);
    assert.ok(html.includes(`"${value}"`), `Review options no longer offers: ${value}`);
  }
  assert.match(html, /"Requested severity levels: " \+ levels \+ "\.\\n\\n"/);
  // It continues the session rather than starting a second review.
  assert.match(html, /api\("\/jobs\/" \+ poll\.jobId \+ "\/reply"/);
  assert.match(html, /Do not re-run the checks from scratch/);

  // Offer only what is actually left, and only where a reply can land.
  assert.match(html, /current >= LEVEL_LADDER\.length - 1/);
  assert.match(html, /for \(var i = current \+ 1; i < LEVEL_LADDER\.length; i\+\+\)/);
  assert.match(html, /job\.status === ["']done["'] && job\.canReply/);

  // The escalation control sits inside the Findings tab, next to the findings
  // it changes, so the review-then-post-more loop needs no navigation at all.
  assert.ok(
    html.indexOf('id="reviewCard"') < html.indexOf('id="annotationsList"'),
    "the review card should sit above the findings it produced",
  );
  assert.ok(
    html.indexOf('id="postMoreRow"') < html.indexOf('id="annotationsList"'),
    "post-the-rest belongs with the review card, not in a separate panel",
  );
});

test("the plugin is one screen: progress banners, it does not take over", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");

  // showPanel used to be a four-way modal switch, which is what made the
  // findings unreachable during a run and forced navigation buttons in both
  // directions between the summary and the list.
  assert.doesNotMatch(html, /id=["'](runPanel|resultPanel)["']/);
  assert.doesNotMatch(html, /showPanel\(["'](run|result)["']\)/);
  assert.match(html, /id=["']runBanner["']/);
  assert.match(html, /function showRunBanner\(/);
  assert.match(html, /\.runbanner\s*\{[\s\S]*position:\s*sticky/);
  assert.doesNotMatch(html, /id=["']activeCheckStatus["']/);
  assert.doesNotMatch(html, /function syncActiveCheckStatus\(/);
  assert.doesNotMatch(html, /id=["']modeSelectionHint["']/);
  assert.doesNotMatch(html, /Choose up to three focused checks/);
  assert.match(html, /\.history-item\s*\{[\s\S]*min-width:\s*0[\s\S]*overflow:\s*hidden/);
  assert.match(html, /\.history-item-preview\s*\{[\s\S]*-webkit-line-clamp:\s*3/);
  assert.match(html, /Check waiting to start/);
  assert.match(html, /if \(\$\(["']runBanner["']\)\.style\.display !== ["']none["'] \|\| poll\.cancelRequested\) return;/);
  assert.match(html, /var jobId = poll\.jobId;[\s\S]*if \(!jobId\) return;[\s\S]*if \(poll\.jobId !== jobId\) return;/);

  // The tab bar lives outside #form, so a run cannot hide it.
  assert.ok(
    html.indexOf('id="tabs"') < html.indexOf('<div id="form">'),
    "the tab bar must sit outside #form or a run hides the navigation",
  );
  assert.match(html, /TOP_TABS\s*=\s*\["design", "findings", "settings"\]/);
  assert.match(html, /DESIGN_TABS\s*=\s*\["review", "question"\]/);
  assert.match(html, /FINDINGS_TABS\s*=\s*\["annotations", "history"\]/);
  assert.ok(
    html.indexOf('id="designCheckTopTab"') < html.indexOf('id="findingsTopTab"') &&
      html.indexOf('id="findingsTopTab"') < html.indexOf('id="settingsTopTab"'),
    "top-level navigation should read CritCheck → Findings → Backend settings",
  );
  assert.ok(
    html.indexOf('id="designCheckPanel"') < html.indexOf('id="designTabs"') &&
      html.indexOf('id="designTabs"') < html.indexOf('id="reviewTab"') &&
      html.indexOf('id="reviewTab"') < html.indexOf('id="questionTab"') &&
      html.indexOf('id="questionTab"') < html.indexOf('id="form"'),
    "New check and Ask belong inside CritCheck, as on main",
  );
  assert.ok(
    html.indexOf('id="annotationsTab"') < html.indexOf('id="historyTab"'),
    "Findings navigation should read On this page → History",
  );
  assert.match(html, /function defaultFormTab\(/);
});

test("a fresh plugin launch opens New check while restored work stays available", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  assert.match(html, /function defaultFormTab\(\)\s*\{\s*return "review";/);
  assert.match(html, /function attachToJob\(jobId, area, options\)/);
  assert.match(html, /if \(options\.selectTab !== false\) showFormTab\("annotations"\);/);

  const stateHandler = html.slice(html.indexOf('if (msg.type === "state")'), html.indexOf('} else if (msg.type === "history-saved")'));
  assert.match(stateHandler, /attachToJob\(savedJob\.jobId, undefined, \{ selectTab: false \}\)/);
  assert.match(stateHandler, /showSavedConversation\("Saved conversation · start a new one to continue", "review"\)/);
});

test("completed review opens Full review and refreshes findings before reporting apply", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");

  assert.match(html, /<details id="reviewSummary" open>/);
  assert.match(html, /function showReviewCard\(status, messages\)[\s\S]*\$\("reviewSummary"\)\.open = true;/);

  const applyCase = code.slice(code.indexOf('case "apply-annotations":'), code.indexOf('case "delete-design-check-annotations":'));
  const refreshed = applyCase.indexOf("await postAnnotationList();");
  const reported = applyCase.indexOf('figma.ui.postMessage({ type: "annotations-applied", result });');
  assert.ok(refreshed >= 0 && reported > refreshed, "the findings list must refresh before apply status is reported");
});

test("copy check exposes only the suggested replacement text", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const start = html.indexOf("function copySuggestionDetails(item) {");
  const end = html.indexOf("\nfunction annotationDetail(item)", start);
  assert.ok(start >= 0 && end > start, "copy suggestion parser should be extractable");
  const parser = new Function(`${html.slice(start, end)}\nreturn { copySuggestionText, copySuggestionDetails };`)();
  const copySuggestionText = parser.copySuggestionText;

  assert.equal(
    copySuggestionText({ message: 'Original: "Tools (2)"\nSuggestion: "Tools (3)"\nWhy: the count is wrong.' }),
    "Tools (3)",
  );
  assert.equal(
    copySuggestionText({ message: '"Tools (2)" → "Tools (3)" — the page lists three tools.' }),
    "Tools (3)",
  );
  assert.equal(
    copySuggestionText({ message: 'The standalone “Learn more” link under Unavailable tools isn\'t descriptive. Use “Learn more about tool availability”.' }),
    "Learn more about tool availability",
  );
  assert.equal(
    parser.copySuggestionDetails({ message: 'The standalone “Learn more” link under Unavailable tools isn\'t descriptive. Use “Learn more about tool availability”.' }).original,
    "Learn more",
  );
  assert.equal(
    copySuggestionText({ message: 'Insert “when” after “unavailable” — “Tools are unavailable when either the count or the header is inconsistent.”' }),
    "Tools are unavailable when either the count or the header is inconsistent.",
  );
  assert.equal(
    copySuggestionText({ message: 'Empty-state body is missing end punctuation: “Try adding tools or fixing issues with the unavailable ones.”' }),
    "Try adding tools or fixing issues with the unavailable ones.",
  );
  assert.equal(
    copySuggestionText({ message: '“Display the a summary of the note field” → “Display a summary of the note field”.' }),
    "Display a summary of the note field",
  );
  assert.equal(copySuggestionText({ message: "This is a non-copy finding." }), "");
  assert.match(html, /record\.category === "copy" \? copySuggestionText\(item\) : ""/);
  assert.match(html, /Copy suggested text/);
  assert.match(html, /navigator\.clipboard\.writeText\(suggestion\)/);
  assert.match(html, /Apply suggested text in Figma/);
  assert.match(html, /COPY_APPLY_ENABLED\s*=\s*false/);
  assert.match(html, /if \(COPY_APPLY_ENABLED && copyDetails\.original\)/);
  assert.match(html, /type: "apply-copy-suggestion"/);
  assert.match(html, /copy-suggestion-applied/);
  assert.match(html, /copy-suggestion-apply-failed/);
});

test("applying a copy suggestion changes only an explicitly targeted text layer", async () => {
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");
  assert.match(code, /async function applyCopySuggestion\(input\)/);
  assert.match(code, /anchor\.type === "TEXT"/);
  assert.match(code, /matches\.length === 1/);
  assert.match(code, /target\.characters = suggestion/);
  assert.match(code, /await loadTextFonts\(target\)/);
  assert.match(code, /figma\.loadFontAsync\(font\)/);
  assert.match(code, /normaliseCopyText\(anchor\.characters\) !== original/);
  assert.match(code, /The text changed since this finding was created/);
  assert.match(code, /Copy the suggestion instead/);
  const applyCase = code.slice(code.indexOf('case "apply-copy-suggestion"'), code.indexOf('case "delete-design-check-annotations"'));
  assert.match(applyCase, /await applyCopySuggestion\(msg\)/);
  assert.match(applyCase, /await postAnnotationList\(\)/);
  assert.match(applyCase, /copy-suggestion-applied/);
});

test("an active run does not show a stale saved card or duplicate empty-state copy", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const attach = html.slice(html.indexOf("function attachToJob("), html.indexOf("function tick()", html.indexOf("function attachToJob(")));
  const count = html.slice(html.indexOf("function renderAnnotationsCount()"), html.indexOf("function renderAnnotations()"));
  const list = html.slice(html.indexOf("function renderAnnotations()"), html.indexOf("function annotationGroupHeading"));

  assert.match(attach, /\$\("reviewCard"\)\.style\.display = "none"/);
  assert.doesNotMatch(count, /No findings on/);
  assert.match(list, /This check is still running\. Findings will appear when it finishes\./);
});

test("findings are grouped by severity and resolve is one click", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");

  assert.match(html, /SEVERITY_ORDER\s*=\s*\["blocker", "high", "medium", "nitpick"\]/);
  assert.match(html, /function annotationGroupHeading\(/);
  assert.match(html, /SEVERITY_ORDER\.concat\(\["unknown"\]\)/);
  // A finding posted from another device has no local severity; grouping it as
  // a nitpick would be a lie, so it gets its own honest heading.
  assert.match(html, /Priority unavailable/);

  // Resolve is on the collapsed row, not behind an expand.
  assert.match(html, /resolve\.className = "ann-quick ann-resolve" \+ \(resolving/);
  assert.match(html, /wrap\.appendChild\(row\);[\s\S]*wrap\.appendChild\(resolve\);/);
  // Batch delete is visible without an extra disclosure click; its warning
  // keeps the destructive action appropriately self-explanatory.
  assert.match(html, /id="annotationsManagement"/);
  assert.doesNotMatch(html, /<details[^>]*id="manageAnnotations"|<summary>Manage findings<\/summary>/);
  assert.doesNotMatch(html, /manageAnnotations/);
  assert.ok(
    html.indexOf('id="annotationsManagement"') < html.indexOf('id="deleteAnnotationsListBtn"'),
    "batch delete should sit in the always-visible findings management area",
  );
});

test("the per-finding controls are drawn icons, not emoji", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");

  assert.match(html, /function icon\(name\)/);
  assert.match(html, /createElementNS\(SVG_NS/);
  // currentColor is what lets a selected toggle tint its glyph. Emoji render
  // in their own fixed palette and ignore `color` entirely, which is why the
  // selected state previously had to be carried by the button's box alone.
  assert.match(html, /stroke: "currentColor"/);
  assert.match(html, /\.ann-actions button\.selected \{[^}]*color: var\(--figma-color-text-brand/s);
  // The button already has an aria-label; a titled glyph would say it twice.
  assert.match(html, /"aria-hidden": "true"/);
  // Same stroke language as the plugin's own icon.svg.
  const iconSvg = await readFile(resolve(here, "../figma-plugin/icon.svg"), "utf8");
  assert.match(iconSvg, /stroke-linecap="round"/);
  assert.match(html, /"stroke-linecap": "round"/);
  // Thumb-down is the up glyph flipped, so the pair cannot drift apart.
  assert.match(html, /name === "thumbDown"/);
  assert.match(html, /transform: "translate\(0,16\) scale\(1,-1\)"/);
  assert.doesNotMatch(html, /\\uD83D|\\u2705|\\u21A9/, "no emoji escapes should remain in the findings UI");
});

/** A one-layer page whose node supports shared plugin data, so the storage
 *  layer can be exercised for real rather than asserted on by regex. */
function storageStub({ nodeWritesFail = false, deviceWritesFail = false } = {}) {
  const store = new Map();
  const device = new Map();
  const node = {
    id: "10:1", name: "Login card", type: "FRAME",
    annotations: [{ labelMarkdown: "## Design Check\nButton label repeats.\n\n`Design Check ID: dc-abc123`" }],
    getSharedPluginData: (ns, key) => store.get(ns + "\u0000" + key) || "",
    setSharedPluginData(ns, key, value) {
      if (nodeWritesFail) throw new Error("document writes refused by this install");
      store.set(ns + "\u0000" + key, value);
    },
  };
  const page = { id: "1:1", name: "Handoff v3", type: "PAGE", findAll: (fn) => [node].filter(fn) };
  node.parent = page;
  global.figma = {
    showUI() {}, on() {}, notify() {},
    fileKey: "File123",
    ui: { postMessage() {}, resize() {} },
    annotations: {
      getAnnotationCategoriesAsync: async () => [],
      addAnnotationCategoryAsync: async () => ({ id: "cat-1", label: "Design Check" }),
    },
    clientStorage: {
      getAsync: async (key) => (device.has(key) ? device.get(key) : null),
      setAsync: async (key, value) => {
        if (deviceWritesFail) throw new Error("no plugin storage");
        device.set(key, value);
      },
      deleteAsync: async (key) => { device.delete(key); },
    },
    root: { name: "ABC-123", getPluginData: () => "", setPluginData() {} },
    currentPage: page,
    getNodeByIdAsync: async (id) => (id === node.id ? node : null),
  };
  global.__html__ = "";
  return { api: requireFromHere("../figma-plugin/code.js"), node, store, device };
}

test("Whole page includes standalone screens alongside sections", async () => {
  const { pageSectionSummary } = await loadPluginCode(() => []);
  assert.deepEqual(pageSectionSummary().map(item => item.id), ["140:4428", "328:19887", "3:1"]);
  global.figma.currentPage.children.push(
    { id: "hidden", type: "FRAME", visible: false },
    { id: "notes", type: "GROUP", findOne: () => null },
    { id: "grouped-screen", type: "GROUP", findOne: predicate => predicate({ type: "FRAME" }) },
    { id: "loose-text", type: "TEXT" },
  );
  assert.deepEqual(pageSectionSummary().map(item => item.id), ["140:4428", "328:19887", "3:1", "grouped-screen"]);
});

test("applying a saved review rejects a different file even with colliding node IDs", async () => {
  const { api, node, store } = storageStub();
  const original = structuredClone(node.annotations);
  await assert.rejects(api.applyDesignCheckAnnotations([{
    finding_id: "dc-other-file", node_id: node.id, category: "flow", issue_key: "missing-recovery",
    message: "Offer a way to retry", severity: "medium",
  }], "job-from-other-file", undefined, "OtherFile"), /different Figma file/);
  assert.deepEqual(node.annotations, original);
  assert.equal(store.size, 0);
});

test("file identity uses document keys or a current URL, never a file name", async () => {
  const { api, device } = storageStub();
  assert.equal(api.fileKeyFromReviewUrl("https://www.figma.com/design/Main/name/branch/Branch?node-id=1-1"), "Branch");
  assert.equal(api.fileKeyFromReviewUrl("https://figma.com/file/File123/name#anchor"), "File123");
  assert.equal(api.fileKeyFromReviewUrl("https://figma.com.evil.invalid/design/File123"), null);
  global.figma.fileKey = undefined;
  device.set("design-check.fileUrls", { "ABC-123": "https://www.figma.com/design/OtherFile" });
  assert.equal(await api.getStoredFileUrl(), null, "legacy name-keyed storage is not authoritative");
  await assert.rejects(api.applyDesignCheckAnnotations([], "unknown-file"), /Figma link/);
  try {
    await api.setStoredFileUrl("https://www.figma.com/design/File123/name");
    assert.equal(await api.getStoredFileUrl(), "https://www.figma.com/design/File123/name");
    const result = await api.applyDesignCheckAnnotations([], "known-file", undefined, "File123");
    assert.equal(result.applied, 0);
  } finally { await api.setStoredFileUrl(""); }
});

test("reworded active findings update the same annotation and retain feedback", async () => {
  const { api, node, store, device } = storageStub();
  node.annotations = [{ label: "A human annotation" }];
  const draft = {
    finding_id: "dc-original", node_id: node.id, category: "copy", issue_key: "missing-recovery",
    message: "Add recovery guidance", severity: "medium",
  };
  await api.applyDesignCheckAnnotations([draft], "job-1", undefined, "File123");
  store.set("designcheck\u0000feedback", JSON.stringify({
    "dc-original": { finding_id: "dc-original", rating: "helpful", note: "Keep this feedback", stored_in: "file" },
  }));
  device.clear(); // A teammate can deduplicate using the metadata in the file.
  const rerun = await api.applyDesignCheckAnnotations([
    { ...draft, finding_id: "dc-reworded", message: "Explain how to retry" },
    { ...draft, finding_id: "dc-different", issue_key: "missing-error-label", message: "Name the error" },
    { ...draft, finding_id: "dc-other-check", category: "state", message: "Show the retry state" },
  ], "job-2", undefined, "File123");
  assert.equal(rerun.updated, 1);
  assert.equal(node.annotations.length, 4, "human annotation and distinct issues survive");
  assert.equal(node.annotations[0].label, "A human annotation");
  assert.match(node.annotations[1].labelMarkdown, /Explain how to retry/);
  assert.match(node.annotations[1].labelMarkdown, /CritCheck ID: dc-original/);
  assert.ok(!node.annotations.some(item => /dc-reworded/.test(item.labelMarkdown || "")));
  const scan = await api.scanCurrentPage();
  assert.equal(scan.feedback["dc-original"].note, "Keep this feedback");
  assert.equal(scan.findingIndex["dc-original"].job_id, "job-2");
});

test("utf8Length measures bytes, not UTF-16 units", async () => {
  const { api } = storageStub();
  // A char-count guard would wave through a payload Figma then rejects: the
  // em dashes and curly quotes in annotation prose are 3 bytes each.
  assert.equal(api.utf8Length("plain"), 5);
  assert.equal(api.utf8Length("é"), 2);
  assert.equal(api.utf8Length("—"), 3);
  assert.equal(api.utf8Length("👍"), 4); // surrogate pair counted once
  assert.equal(api.utf8Length(""), 0);
});

test("a resolved finding is recorded on the layer, inside the file", async () => {
  const { api, node, store } = storageStub();
  const out = await api.resolveDesignCheckAnnotation({
    finding_id: "dc-abc123", node_id: "10:1", rating: "not_helpful", note: "wrong about the label",
    job_id: "job-1", check: "copy", issue_key: "repeated-button-label", severity: "blocker",
  });

  assert.equal(out.record.stored_in, "file");
  assert.equal(node.annotations.length, 0, "the annotation should be gone from the canvas");

  const parsed = JSON.parse(store.get("designcheck\u0000resolved"));
  assert.equal(parsed[0].finding_id, "dc-abc123");
  assert.equal(parsed[0].message, "Button label repeats.", "the text is read off the canvas");
  assert.equal(parsed[0].rating, "not_helpful");
  assert.equal(parsed[0].severity, "blocker");
  assert.equal(parsed[0].file_key, "File123");
  assert.equal(parsed[0].page_id, "1:1");
  assert.equal(parsed[0].issue_key, "repeated-button-label");

  // The record is findable with no annotation left to find it by — which is
  // the whole reason the page scan reads plugin data on the same walk.
  const scan = await api.scanCurrentPage();
  assert.equal(scan.annotations.length, 0);
  assert.equal(scan.resolved.length, 1);
  assert.equal(scan.resolved[0].finding_id, "dc-abc123");
});

test("resolve keeps the annotation when nothing can record it", async () => {
  const { api, node } = storageStub({ nodeWritesFail: true, deviceWritesFail: true });
  await assert.rejects(
    () => api.resolveDesignCheckAnnotation({ finding_id: "dc-abc123", node_id: "10:1" }),
    /no plugin storage/,
  );
  // The safety property, now across both backends: destroying the finding and
  // keeping nothing is the one outcome this feature exists to prevent.
  assert.equal(node.annotations.length, 1, "a failed record must not delete the annotation");
});

test("resolve falls back to this device when the document refuses writes", async () => {
  const { api, node, device } = storageStub({ nodeWritesFail: true });
  const out = await api.resolveDesignCheckAnnotation({ finding_id: "dc-abc123", node_id: "10:1" });
  assert.equal(out.record.stored_in, "device", "and it says so, so the UI can tell the designer");
  assert.equal(node.annotations.length, 0);
  assert.ok(Array.isArray(device.get("design-check.resolvedFindings")));
  assert.equal(out.resolved.length, 1, "a device-stored record still shows in the list");
});

test("undo restores the annotation and clears the record", async () => {
  const { api, node, store } = storageStub();
  await api.resolveDesignCheckAnnotation({ finding_id: "dc-abc123", node_id: "10:1", check: "copy", severity: "blocker" });
  const back = await api.unresolveDesignCheckFinding("dc-abc123", "10:1");

  assert.equal(node.annotations.length, 1, "the annotation is back on the canvas");
  assert.match(node.annotations[0].labelMarkdown, /CritCheck ID: dc-abc123/, "under its original finding id");
  assert.match(node.annotations[0].labelMarkdown, /Button label repeats\./);
  assert.equal(back.resolved.length, 0);
  assert.deepEqual(JSON.parse(store.get("designcheck\u0000resolved")), []);
});

test("a verdict written to the file outranks a stale one on the device", async () => {
  const { api, node, store, device } = storageStub();
  device.set("design-check.annotationFeedback", {
    "dc-abc123": { finding_id: "dc-abc123", rating: "helpful", stored_in: "device" },
  });
  store.set("designcheck\u0000feedback", JSON.stringify({
    "dc-abc123": { finding_id: "dc-abc123", rating: "not_helpful", stored_in: "file" },
  }));
  const scan = await api.scanCurrentPage();
  assert.equal(scan.feedback["dc-abc123"].rating, "not_helpful");
  assert.equal(node.type, "FRAME");
});

test("built-in and custom rejections are shared, suppress reworded issues, and Undo restores them", async () => {
  for (const category of ["copy", "custom"]) {
    const { api, node, store } = storageStub();
    const finding = {
      finding_id: "dc-abc123", node_id: "10:1", category,
      issue_key: "action-label-capitalization", message: "Button label repeats.",
      reason: "This is the product's intended casing",
    };
    const saved = await api.markReviewedDecision(finding);
    assert.equal(saved.stored_in, "file");
    assert.equal(node.annotations.length, 0, "marking reviewed removes the rejected suggestion from active findings");
    assert.equal(JSON.parse(store.get("designcheck\u0000reviewedDecisions"))[0].issue_key, finding.issue_key);
    const teammateScan = await api.scanCurrentPage();
    const teammateDecisions = await api.mergedReviewedDecisions(teammateScan.reviewedDecisions);
    assert.equal(teammateDecisions[0].stored_in, "file");
    const applied = await api.applyDesignCheckAnnotations([
      { finding_id: "dc-reworded", node_id: "10:1", category, issue_key: finding.issue_key,
        message: "Use title case here", severity: "nitpick" },
      { finding_id: "dc-different", node_id: "10:1", category, issue_key: "missing-error-guidance",
        message: "Explain recovery", severity: "medium" },
    ], "job-repeat");
    assert.equal(applied.suppressed, 1);
    assert.equal(applied.applied, 1, "a different issue on the same layer remains eligible");
    await api.undoReviewedDecision(saved);
    assert.equal(node.annotations.length, 2, "Undo restores the original finding alongside other issues");
    assert.deepEqual(await api.mergedReviewedDecisions((await api.scanCurrentPage()).reviewedDecisions), []);
    assert.deepEqual(JSON.parse(store.get("designcheck\u0000reviewedDecisions")), []);
  }
});

test("rejected decisions have a visible list with Undo and storage labels", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  assert.match(html, /id="annotationsReviewedRow"/);
  assert.match(html, /id="annotationsReviewedList"/);
  assert.match(html, /function renderReviewed\(/);
  assert.match(html, /reject\.appendChild\(icon\("reject"\)\)/);
  assert.match(html, /wrap\.appendChild\(resolve\);\s*wrap\.appendChild\(reject\);/);
  assert.doesNotMatch(html, /createTextNode\("Reject"\)/);
  assert.match(html, /count \+ " rejected"/);
  assert.doesNotMatch(html, /Mark reviewed \/ Not applicable/);
  assert.match(html, /this device only/);
  assert.match(html, /type: "undo-reviewed-decision"/);
  assert.match(html, /receiveAnnotations\(msg\.annotations, msg\.pageId\)/);
});

test("repeat reviews receive both histories and Undo clears them", async () => {
  const { api, store, device } = storageStub();
  const rejected = await api.markReviewedDecision({
    finding_id: "dc-abc123", node_id: "10:1", category: "copy",
    issue_key: "repeated-button-label", reason: "Intentional label",
  });
  await api.applyDesignCheckAnnotations([{
    finding_id: "dc-handled", node_id: "10:1", category: "copy",
    issue_key: "missing-error-guidance", message: "Explain recovery", severity: "medium",
  }], "job-2");
  // The file index is authoritative even when the UI sends old metadata.
  await api.resolveDesignCheckAnnotation({
    finding_id: "dc-handled", node_id: "10:1", check: "general",
    note: "Added recovery text",
  });
  device.clear(); // A teammate reads the records from the file.
  device.set("design-check.resolvedFindings", [
    { file_key: "OtherFile", page_id: "1:1", node_id: "10:1", finding_id: "dc-other-file" },
    { file_key: "File123", page_id: "2:1", node_id: "10:1", finding_id: "dc-other-page" },
  ]);
  const history = await api.reviewHistoryForCurrentPage();
  assert.equal(history.reviewedDecisions.length, 1);
  assert.equal(history.reviewedDecisions[0].reason, "Intentional label");
  assert.equal(history.reviewedDecisions[0].annotation, undefined);
  assert.equal(history.resolvedFindings.length, 1);
  assert.equal(history.resolvedFindings[0].finding_id, "dc-handled");
  assert.equal(history.resolvedFindings[0].check, "copy");
  assert.equal(history.resolvedFindings[0].issue_key, "missing-error-guidance");
  assert.equal(history.resolvedFindings[0].note, "Added recovery text");
  await api.undoReviewedDecision(rejected);
  await api.unresolveDesignCheckFinding("dc-handled", "10:1");
  assert.deepEqual(await api.reviewHistoryForCurrentPage(), { reviewedDecisions: [], resolvedFindings: [] });
  assert.deepEqual(JSON.parse(store.get("designcheck\u0000resolved")), []);
});

test("a resolved finding does not come back on the next run, and Restore still re-opens it", async () => {
  const { api, node } = storageStub();
  await api.resolveDesignCheckAnnotation({
    finding_id: "dc-abc123", node_id: "10:1", check: "copy", issue_key: "repeated-button-label",
  });
  // The next run sees the same unchanged layer and words the issue differently.
  const rerun = await api.applyDesignCheckAnnotations([
    { finding_id: "dc-reworded", node_id: "10:1", category: "copy", issue_key: "repeated-button-label",
      message: "This label appears twice", severity: "medium" },
    { finding_id: "dc-abc123", node_id: "10:1", category: "copy", issue_key: "repeated-button-label",
      message: "Button label repeats.", severity: "medium" },
    { finding_id: "dc-different", node_id: "10:1", category: "copy", issue_key: "missing-error-guidance",
      message: "Explain recovery", severity: "medium" },
  ], "job-rerun");
  assert.equal(rerun.suppressed, 2);
  assert.equal(rerun.applied, 1, "a different issue on the same layer remains eligible");
  assert.equal(node.annotations.length, 1);

  const back = await api.unresolveDesignCheckFinding("dc-abc123", "10:1");
  assert.equal(back.result.applied, 1, "Restore bypasses the history that holds the finding back");
  assert.equal(node.annotations.length, 2);
});

test("a finding with no recorded issue key can still be rejected and stays rejected", async () => {
  const { api, node } = storageStub();
  // The UI's fallback identity for a finding missing from the index.
  const saved = await api.markReviewedDecision({
    finding_id: "dc-abc123", node_id: "10:1", category: "general", issue_key: "legacy-dc-abc123",
  });
  assert.equal(saved.stored_in, "file");
  assert.equal(node.annotations.length, 0);
  const rerun = await api.applyDesignCheckAnnotations([
    { finding_id: "dc-abc123", node_id: "10:1", category: "general", issue_key: "repeated-button-label",
      message: "Button label repeats.", severity: "medium" },
    // The reviewer recognised a reworded version and carried the legacy key,
    // under the check it actually ran rather than the unknown one recorded.
    { finding_id: "dc-reworded", node_id: "10:1", category: "copy", issue_key: "legacy-dc-abc123",
      message: "The button text is duplicated", severity: "medium" },
    { finding_id: "dc-different", node_id: "10:1", category: "copy", issue_key: "missing-error-guidance",
      message: "Explain recovery", severity: "medium" },
  ], "job-rerun");
  assert.equal(rerun.suppressed, 2);
  assert.equal(rerun.applied, 1, "a different issue on the same layer remains eligible");
});

test("an older resolved record with no issue key gets one the reviewer can reuse", async () => {
  const { api, device } = storageStub();
  device.set("design-check.resolvedFindings", [
    { file_key: "File123", page_id: "1:1", node_id: "10:1", finding_id: "dc-old", message: "Old wording" },
  ]);
  const history = await api.reviewHistoryForCurrentPage();
  assert.equal(history.resolvedFindings[0].issue_key, "legacy-dc-old");
  const rerun = await api.applyDesignCheckAnnotations([
    { finding_id: "dc-new", node_id: "10:1", category: "state", issue_key: "legacy-dc-old",
      message: "New wording", severity: "medium" },
  ], "job-rerun");
  assert.equal(rerun.suppressed, 1);
});

test("Reject is always available, reports failures where they are seen, and is recorded as a usage event", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  // A missing index entry used to disable Reject while it still looked enabled.
  assert.doesNotMatch(html, /reject\.disabled = [^;]*issueKeyForFinding/);
  assert.match(html, /return id \? \("legacy-" \+ id\)\.slice\(0, 80\) : null;/);
  // A click while another save is in flight waits its turn instead of being dropped.
  assert.doesNotMatch(html, /Try again in a moment/);
  assert.match(html, /function changeReviewedDecision\(item, decision, undo\) \{\s*queueFindingAction\(/);
  assert.match(html, /function resolveAnnotation\(item\) \{\s*queueFindingAction\("resolve"/);
  // Every way a save can end starts the next one.
  for (const type of ["reviewed-decision-saved", "reviewed-decision-undone", "reviewed-decision-error",
    "annotation-resolved", "annotation-resolve-failed"]) {
    const branch = html.split(`msg.type === "${type}"`)[1].split("} else if (msg.type")[0];
    assert.match(branch, /drainFindingActions\(\);/, `${type} must start the next queued action`);
  }
  assert.match(html, /showFollowupToast\("Couldn't save that change: "/);
  // Rejections land in the same events table as ratings and resolves.
  assert.match(html, /sendDesignCheckEvent\("finding_rejected", rejectionEventRecord\(msg\.record\)/);
  assert.match(html, /function rejectionEventRecord\(record\)[\s\S]{0,700}note: record\.reason/);
  assert.doesNotMatch(html.match(/function rejectionEventRecord[\s\S]*?\n\}/)[0], /annotation:/);
});

test("legacy resolved history is limited to its known file and current page", async () => {
  const { api, device } = storageStub();
  device.set("design-check.resolvedFindings", [
    { file_key: "File123", node_id: "10:1", finding_id: "dc-legacy-local" },
    { file_key: "File123", node_id: "other-node", finding_id: "dc-unknown-page" },
    { file_key: null, node_id: "10:1", finding_id: "dc-unknown-file" },
  ]);
  const merged = await api.mergedResolved([
    { node_id: "10:1", finding_id: "dc-legacy-shared", message: "Handled" },
  ]);
  assert.deepEqual(merged.map((entry) => entry.finding_id).sort(), ["dc-legacy-local", "dc-legacy-shared"]);
  assert.ok(merged.every((entry) => entry.file_key === "File123" && entry.page_id === "1:1"));
});

test("a teammate can read a staged finding's issue identity from the Figma file", async () => {
  const { api, store, device } = storageStub();
  const finding = {
    finding_id: "dc-new-issue", node_id: "10:1", category: "copy",
    issue_key: "missing-error-guidance", message: "Explain how to recover.", severity: "medium",
  };
  const applied = await api.applyDesignCheckAnnotations([finding], "job-new");
  assert.equal(applied.applied, 1);
  assert.equal(JSON.parse(store.get("designcheck\u0000findingIndex"))[finding.finding_id].issue_key, finding.issue_key);
  device.clear(); // A teammate has no local finding index from this run.
  const scan = await api.scanCurrentPage();
  assert.equal(scan.findingIndex[finding.finding_id].category, "copy");
  assert.equal(scan.findingIndex[finding.finding_id].issue_key, finding.issue_key);
});

test("Not applicable falls back to this device with a clear storage label", async () => {
  const { api, node, device } = storageStub({ nodeWritesFail: true });
  const saved = await api.markReviewedDecision({
    finding_id: "dc-abc123", node_id: "10:1", category: "copy",
    issue_key: "action-label-capitalization", message: "Button label repeats.",
  });
  assert.equal(saved.stored_in, "device");
  assert.equal(node.annotations.length, 0, "device fallback still removes the rejected suggestion");
  assert.equal((device.get("design-check.reviewedDecisions") || {}).File123.length, 1);
  assert.equal((await api.mergedReviewedDecisions([]))[0].stored_in, "device");
  await api.undoReviewedDecision(saved);
  assert.equal(node.annotations.length, 1, "Undo restores the original annotation");
  assert.deepEqual(await api.mergedReviewedDecisions([]), []);
});

/** A page of `plain` unannotated layers plus one that carries a finding, with
 *  every shared-plugin-data read counted. */
function pageScanStub(plain) {
  let reads = 0;
  const device = new Map();
  const mk = (id, name) => {
    const store = new Map();
    return {
      id, name, type: "FRAME", annotations: [],
      getSharedPluginData(ns, key) { reads += 1; return store.get(ns + "\u0000" + key) || ""; },
      setSharedPluginData(ns, key, value) { store.set(ns + "\u0000" + key, value); },
    };
  };
  const annotated = mk("10:1", "Login card");
  annotated.annotations = [{ labelMarkdown: "## Design Check\nRepeats the heading.\n\n`Design Check ID: dc-abc123`" }];
  const nodes = [annotated].concat(Array.from({ length: plain }, (_, i) => mk(`20:${i}`, `Layer ${i}`)));
  const page = { id: "1:1", name: "Handoff v3", type: "PAGE", findAll: (fn) => nodes.filter(fn) };
  nodes.forEach((node) => { node.parent = page; });
  const posted = [];
  global.figma = {
    showUI() {}, on() {}, notify() {},
    fileKey: "File123",
    ui: { postMessage: (msg) => posted.push(msg), resize() {} },
    annotations: { getAnnotationCategoriesAsync: async () => [], addAnnotationCategoryAsync: async () => ({ id: "c" }) },
    clientStorage: {
      getAsync: async (key) => (device.has(key) ? device.get(key) : null),
      setAsync: async (key, value) => { device.set(key, value); },
      deleteAsync: async (key) => { device.delete(key); },
    },
    root: { name: "ABC-123", getPluginData: () => "", setPluginData() {} },
    currentPage: page,
    getNodeByIdAsync: async (id) => nodes.find((node) => node.id === id) || null,
  };
  global.__html__ = "";
  return {
    api: requireFromHere("../figma-plugin/code.js"),
    posted, device, nodes,
    reads: () => reads,
    resetReads: () => { reads = 0; },
  };
}

test("the page scan stops interrogating every layer once its index is built", async () => {
  const plain = 200;
  const stub = pageScanStub(plain);

  // First scan on a page has to walk it to discover which layers hold
  // resolved records — there is no annotation left on those to find them by.
  const first = await stub.api.scanCurrentPage();
  assert.equal(first.annotations.length, 1);
  assert.ok(stub.reads() >= plain, `the first scan should walk the page, saw ${stub.reads()} reads`);
  assert.deepEqual(await stub.api.resolvedIndexFor("1:1"), [], "and record that no layer carries one");

  // Every scan after that is bounded by findings, not by page size. This is
  // the regression that made opening the plugin feel stuck: two reads per
  // layer, thousands of layers, on the main thread before first paint.
  stub.resetReads();
  const second = await stub.api.scanCurrentPage();
  assert.equal(second.annotations.length, 1);
  assert.ok(
    stub.reads() <= 4,
    `a scan with a built index should read a handful, not ${stub.reads()} (page has ${plain + 1} layers)`,
  );
});

test("resolving keeps the scan index in step instead of waiting for a rebuild", async () => {
  const stub = pageScanStub(20);
  await stub.api.scanCurrentPage(); // builds an empty index
  assert.deepEqual(await stub.api.resolvedIndexFor("1:1"), []);

  await stub.api.resolveDesignCheckAnnotation({ finding_id: "dc-abc123", node_id: "10:1" });
  assert.deepEqual(await stub.api.resolvedIndexFor("1:1"), ["10:1"], "the carrier is indexed immediately");

  // And a scan that trusts the index still finds the record, with no
  // annotation anywhere to lead it there.
  stub.resetReads();
  const scan = await stub.api.scanCurrentPage();
  assert.equal(scan.annotations.length, 0);
  assert.equal(scan.resolved.length, 1);
  assert.ok(stub.reads() <= 4, `indexed lookup should stay cheap, saw ${stub.reads()}`);

  await stub.api.unresolveDesignCheckFinding("dc-abc123", "10:1");
  assert.deepEqual(await stub.api.resolvedIndexFor("1:1"), [], "and dropped again when undone");
});

test("first paint does not wait for the page scan", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");

  // pushState carries only what is cheap to read; the list is requested lazily
  // when the user enters Findings.
  const pushState = code.slice(code.indexOf("async function pushState()"), code.indexOf("figma.on(\"selectionchange\""));
  assert.doesNotMatch(pushState, /scanCurrentPage/, "pushState must not walk the page");
  const initCase = code.slice(code.indexOf('case "init":'), code.indexOf('case "save-settings":'));
  assert.match(initCase, /await pushState\(\);[\s\S]*annotations-loading[\s\S]*postAnnotationList\(\);/);
  assert.doesNotMatch(initCase, /await postAnnotationList/);
  // A page change invalidates the list, so it is re-read there too.
  assert.match(code, /currentpagechange[\s\S]{0,120}await postAnnotationList\(\)/);

  // Entering Findings is the explicit point at which the page walk begins.
  assert.match(html, /if \(annotationScanInFlight\) return;/);
  assert.match(html, /msg\.type === "annotations-loading"/);
  assert.match(html, /setAnnotationScanLoading\(false\);/);
  assert.match(html, /function receiveAnnotations\([\s\S]*annState\.scanned = true;/);
  assert.match(html, /if \(active === "annotations"\) requestAnnotationList\(\);/);
  assert.match(html, /className = "ann-skeleton-card"/);
  assert.match(html, /Date\.now\(\) - annState\.scannedAt < 10000/);
  assert.match(html, /setAnnotationScanLoading\(false\);\s*\nrenderAnnotations\(\);\s*\npost\(\{ type: "init" \}\);/);
  // The first-open tab is intentional and does not depend on a scan or a
  // restored conversation having arrived yet.
  assert.match(html, /function defaultFormTab\(\)\s*\{\s*return "review";/);
});

test("page changes refresh context without resetting the user's current workflow", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const stateHandler = html.slice(html.indexOf('if (msg.type === "state")'), html.indexOf('} else if (msg.type === "history-saved")'));

  assert.match(stateHandler, /var firstState = !hasReceivedInitialState/);
  assert.match(stateHandler, /if \(firstState\) showFormTab\(defaultFormTab\(\)\)/);
  assert.match(stateHandler, /if \(firstState && savedJob && !poll\.timer\)/);
  assert.match(stateHandler, /if \(firstState\) \{[\s\S]*applySelectedModes\(\[\], true\)/);
  assert.match(stateHandler, /changedPage[\s\S]*setAnnotationScanLoading\(true\)/);
});

test("finding cards put the critique before layer metadata and progressively disclose controls", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const card = html.slice(html.indexOf("function annotationCard("), html.indexOf("function annotationDetail("));

  assert.ok(
    card.indexOf('message.className = "ann-message"') < card.indexOf('name.className = "ann-node ann-index"'),
    "finding text should lead; the layer name is supporting metadata",
  );
  assert.match(html, /\.ann-message \{[^}]*font-weight: 600/s);
  assert.doesNotMatch(html, /\.ann-node \{[^}]*font-weight:/s);
  assert.match(html, /annotationDetailLabel\("Was this useful\?"\)/);
  assert.match(html, /annotationDetailLabel\("Ask a follow-up"\)/);
  assert.match(html, /note\.placeholder = "Write feedback \(optional\)"/);
  assert.match(html, /saveFeedback\.textContent = "Save feedback"/, "written feedback should have an explicit submit action");
  assert.match(html, /ann-feedback-status/, "save state should appear beside the feedback field");
  assert.match(html, /document\.createDocumentFragment\(\)/, "the list should commit its cards in one DOM update");
  assert.match(html, /function openAnnotation\([\s\S]*refreshAnnotationCard\(findingId\)/, "opening one card should not rebuild the full list");
});

test("routine finding actions avoid redundant full-page scans", async () => {
  const code = await readFile(resolve(here, "../figma-plugin/code.js"), "utf8");
  const feedback = code.slice(code.indexOf('case "save-annotation-feedback"'), code.indexOf('case "resolve-annotation"'));
  const resolveCase = code.slice(code.indexOf('case "resolve-annotation"'), code.indexOf('case "unresolve-annotation"'));
  const unresolveCase = code.slice(code.indexOf('case "unresolve-annotation"'), code.indexOf('case "check-scope"'));

  assert.doesNotMatch(feedback, /scanCurrentPage|postAnnotationList/, "saving a rating should not walk the page");
  assert.doesNotMatch(resolveCase, /postAnnotationList/, "resolve already returns its refreshed scan");
  assert.doesNotMatch(unresolveCase, /postAnnotationList/, "restore already returns its refreshed scan");
  assert.match(resolveCase, /annotations: update\.annotations/);
  assert.match(unresolveCase, /annotations: update\.annotations/);
});

test("the annotation body drops the heading the category already provides", async () => {
  const { api, node } = storageStub();
  // Round-trip through the real apply path rather than calling the label
  // builder directly, so this covers what actually lands on the canvas.
  await api.resolveDesignCheckAnnotation({ finding_id: "dc-abc123", node_id: "10:1" });
  await api.unresolveDesignCheckFinding("dc-abc123", "10:1");

  const label = node.annotations[0].labelMarkdown;
  assert.doesNotMatch(label, /## CritCheck/, "the category panel already says this");
  assert.match(label, /^Button label repeats\./, "the finding text leads");
  assert.match(label, /`CritCheck ID: dc-abc123`$/, "and the marker still closes it");
});

test("the heading survives where the editor refuses to create the category", async () => {
  const { api } = storageStub();
  const finding = { message: "Fix this", finding_id: "dc-x" };
  const legacyFinding = { message: "[High-Priority] Fix this", finding_id: "dc-legacy" };

  // A restricted or older editor exposes annotations but not category
  // creation. With no category the heading is the only thing attributing the
  // note to Design Check, so dropping it unconditionally would orphan it.
  assert.match(api.labelMarkdownFor(finding, false), /^## CritCheck\nFix this/);
  assert.doesNotMatch(api.labelMarkdownFor(finding, true), /## CritCheck/);

  // Either way the text is readable back out, so a list built from older
  // annotations and newer ones looks the same.
  assert.equal(api.annotationBodyText({ labelMarkdown: api.labelMarkdownFor(finding, false) }), "Fix this");
  assert.equal(api.annotationBodyText({ labelMarkdown: api.labelMarkdownFor(finding, true) }), "Fix this");
  assert.match(api.labelMarkdownFor(legacyFinding, true), /^Fix this/);
  assert.doesNotMatch(api.labelMarkdownFor(legacyFinding, true), /High-Priority/);
});

/** storageStub's root ignores shared plugin data; this gives the document a
 *  real one so the harvest index can be exercised. */
function docIndexStub() {
  const stub = storageStub();
  const rootStore = new Map();
  global.figma.root.getSharedPluginData = (ns, key) => rootStore.get(ns + "\u0000" + key) || "";
  global.figma.root.setSharedPluginData = (ns, key, value) => { rootStore.set(ns + "\u0000" + key, value); };
  return { ...stub, rootStore };
}

test("a record write indexes its layer in the file, for the REST harvest", async () => {
  const { api, rootStore } = docIndexStub();
  await api.resolveDesignCheckAnnotation({ finding_id: "dc-abc123", node_id: "10:1" });

  // An external job can now fetch only these node ids with
  // plugin_data=shared, instead of pulling the whole document.
  const index = JSON.parse(rootStore.get("designcheck\u0000recordIndex"));
  assert.equal(index.v, 1);
  assert.deepEqual(index.pages["1:1"], ["10:1"]);
  assert.deepEqual(api.readDocRecordIndex(), { "1:1": ["10:1"] });
});

test("a rating indexes its layer, and a layer leaves the index only when empty", async () => {
  const { api, node } = docIndexStub();

  // A verdict is a record too, so the harvest has to be able to find its layer.
  const where = await api.saveAnnotationFeedback({
    finding_id: "dc-abc123", node_id: "10:1", rating: "not_helpful", note: "wrong",
  });
  assert.equal(where, "file");
  assert.deepEqual(api.readDocRecordIndex(), { "1:1": ["10:1"] });

  // Resolving the same finding must not double-list the layer.
  await api.resolveDesignCheckAnnotation({ finding_id: "dc-abc123", node_id: "10:1" });
  assert.deepEqual(api.readDocRecordIndex(), { "1:1": ["10:1"] }, "listed once, not twice");

  // Undo clears the resolution, but the verdict is still on the layer — so it
  // stays indexed. De-indexing here would hide the rating from the harvest.
  await api.unresolveDesignCheckFinding("dc-abc123", "10:1");
  assert.deepEqual(api.readDocRecordIndex(), { "1:1": ["10:1"] }, "the verdict still lives here");
  assert.equal(node.annotations.length, 1);

  // Clear the verdict as well and the layer holds nothing, so it drops out
  // entirely — an empty entry is pruned rather than left as noise.
  await api.saveAnnotationFeedback({ finding_id: "dc-abc123", node_id: "10:1", rating: null });
  assert.deepEqual(api.readDocRecordIndex(), {}, "nothing left on this page to harvest");
});

test("opening a page with no records does not write to the document", async () => {
  const { api, rootStore, node } = docIndexStub();
  node.annotations = []; // nothing of ours anywhere on this page
  await api.scanCurrentPage();
  assert.equal(rootStore.size, 0, "a scan must not dirty someone's file just to be opened");
});

test("the file index spares a second device the full walk", async () => {
  const { api, rootStore } = docIndexStub();
  await api.resolveDesignCheckAnnotation({ finding_id: "dc-abc123", node_id: "10:1" });
  assert.ok(rootStore.get("designcheck\u0000recordIndex"));

  // Simulate a teammate: same file, empty clientStorage, so no device cache.
  global.figma.clientStorage.getAsync = async () => null;
  const scan = await api.scanCurrentPage();
  assert.equal(scan.resolved.length, 1, "the record is found via the file index alone");
  assert.equal(scan.resolved[0].finding_id, "dc-abc123");
});

test("usage events are opt-in on the backend and never load-bearing", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const manifest = JSON.parse(await readFile(resolve(here, "../figma-plugin/manifest.json"), "utf8"));
  const server = await readFile(resolve(here, "server.mjs"), "utf8");

  // The plugin UI's sandboxed iframe sends Origin: null, which many gateways
  // reject, so events relay server-to-server through the backend's /events.
  // The endpoint and token are operator configuration, off by default.
  assert.match(server, /const EVENTS_URL = String\(process\.env\.EVENTS_URL \|\| ""\)\.trim\(\);/);
  assert.match(server, /const eventsEnabled = !!EVENTS_URL;/);
  assert.match(server, /if \(!eventsEnabled\) return res\.status\(204\)\.end\(\);/);
  assert.match(server, /events: \{ enabled: eventsEnabled \}/, "/health must report whether events are on");
  assert.doesNotMatch(server, /https:\/\/[^"'\s]*\/events/, "no events endpoint may be hard-coded");
  assert.match(server, /app\.post\("\/events"/);
  assert.match(html, /api\("\/events", \{ method: "POST", body: body/);
  assert.match(html, /sendDesignCheckEvent\("finding_rated"/);
  assert.match(html, /sendDesignCheckEvent\("finding_resolved"/);

  // Nothing is sent unless the backend says events are on — and no error
  // either. The Figma file already holds the verdict.
  assert.match(html, /eventsEnabled: false/);
  assert.match(html, /state\.eventsEnabled = !!\(h\.events && h\.events\.enabled\);/);
  assert.match(html, /if \(!state\.eventsEnabled\) return;/);
  assert.match(html, /\.catch\(function \(e\) \{[\s\S]{0,240}console\.warn\("CritCheck: feedback not sent/);
  // No token ships in the plugin bundle.
  assert.doesNotMatch(html, /EVENTS_TOKEN|eventsToken/);
  assert.doesNotMatch(html, /\b[0-9a-f]{48,}\b/, "no long hex secrets in the plugin bundle");

  // helpful/not_helpful map onto an integer rating column. `undefined`
  // (not `null`) so JSON.stringify omits the key on a plain resolve.
  assert.match(html, /rating: record\.rating === "helpful" \? 1 : record\.rating === "not_helpful" \? -1 : undefined/);
  // A row has to be readable on its own, so it carries the finding text.
  assert.match(html, /finding_text: findingText \|\| record\.message \|\| undefined/);
  // One device, one id — otherwise thirty ratings from one designer read as
  // thirty designers agreeing.
  assert.match(html, /function installId\(/);

  const domains = manifest.networkAccess.allowedDomains;
  assert.ok(domains.includes("http://localhost:8787"), "the backend must be reachable");
  assert.ok(!domains.includes("*") && !manifest.networkAccess.devAllowedDomains.includes("*"), "no wildcard network access");
  assert.ok(manifest.networkAccess.reasoning, "publishing with localhost requires a reasoning string");
});

test("rejects and resolves clicked during a save run in order, once each", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const source = ["findingActionKind", "queueFindingAction", "drainFindingActions"]
    .map((name) => html.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0])
    .join("\n");
  const annState = { reviewingId: null, resolvingId: null, actionQueue: [] };
  const ran = [];
  const queue = new Function("annState", "refreshAnnotationCard", "renderReviewed",
    `${source}\nreturn { queueFindingAction, drainFindingActions, findingActionKind };`,
  )(annState, () => {}, () => {});
  const start = (kind, id) => () => {
    ran.push(kind + ":" + id);
    annState[kind === "resolve" ? "resolvingId" : "reviewingId"] = id;
  };
  const finish = () => { annState.reviewingId = null; annState.resolvingId = null; queue.drainFindingActions(); };

  queue.queueFindingAction("reject", "a", start("reject", "a"));
  queue.queueFindingAction("resolve", "b", start("resolve", "b"));
  queue.queueFindingAction("reject", "c", start("reject", "c"));
  queue.queueFindingAction("reject", "b", start("reject", "b")); // b is already waiting
  queue.queueFindingAction("reject", "a", start("reject", "a")); // a is already saving
  assert.deepEqual(ran, ["reject:a"], "only one save runs at a time");
  assert.equal(queue.findingActionKind("b"), "resolve", "a waiting card still shows its pending action");

  finish();
  assert.deepEqual(ran, ["reject:a", "resolve:b"]);
  finish();
  finish();
  assert.deepEqual(ran, ["reject:a", "resolve:b", "reject:c"]);
  assert.equal(annState.actionQueue.length, 0);
});

test("run analytics are recorded once per run, never with question or check text", async () => {
  const html = await readFile(resolve(here, "../figma-plugin/ui.html"), "utf8");
  const server = await readFile(resolve(here, "server.mjs"), "utf8");
  const fn = (name) => html.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0];

  // Reopening the plugin replays the last run's ending; it must not double-count.
  const state = { settings: {} };
  const sent = [];
  const once = new Function("state", "saveSettings", "sendRunEvent", "RECORDED_RUNS_LIMIT",
    `${fn("sendRunEventOnce")}\nreturn sendRunEventOnce;`,
  )(state, () => {}, (event, fields) => sent.push(event + ":" + fields.review_id), 3);
  once("finished:job-1", "check_finished", { review_id: "job-1" });
  once("finished:job-1", "check_finished", { review_id: "job-1" });
  once("posted:job-1", "findings_posted", { review_id: "job-1" });
  assert.deepEqual(sent, ["check_finished:job-1", "findings_posted:job-1"]);
  for (const id of ["a", "b", "c"]) once("finished:" + id, "check_finished", { review_id: id });
  assert.equal(state.settings.recordedRuns.length, 3, "the remembered runs are capped");

  // Every requested moment is wired to an event.
  for (const event of ["check_started", "question_asked", "findings_posted"]) {
    assert.match(html, new RegExp(`sendRunEvent(Once)?\\([^;]*?"${event}"`), `${event} is never sent`);
  }
  assert.match(html, /questionJob \? "question_finished" : "check_finished"/);
  assert.match(html, /function finishRun\(job\) \{\s*var questionJob = isQuestionJob\(job\);\s*recordRunFinished\(job, questionJob\);/);
  for (const event of ["finding_copied", "finding_copy_applied", "finding_rejection_undone", "finding_restored"]) {
    assert.match(html, new RegExp(`sendDesignCheckEvent\\("${event}"`), `${event} is never sent`);
  }
  // Which checks were sent goes in the mode column and the raw detail.
  assert.match(fn("startRun"), /mode: body\.modes\.join\(","\)/);
  assert.match(fn("startRun"), /checks: body\.modes,/);

  // Text the designer typed stays out of every run row; only its presence is recorded.
  const runSites = ["startRun", "startQuestion", "sendReply", "postMoreFindings", "recordRunFinished"].map(fn).join("\n");
  assert.doesNotMatch(runSites, /sendRunEvent[^;]*\b(question|text|customCheckPrompt|additionalInstructions|prd)\s*[,}]/);
  assert.match(fn("startRun"), /has_custom_check: Boolean\(body\.customCheckPrompt\)/);

  // The backend says why a run failed, so the column is not a guess.
  for (const category of ["deadline", "infrastructure", "abandoned", "exception"]) {
    assert.match(server, new RegExp(`job\\.errorCategory = "${category}"`));
  }
  assert.match(server, /errorCategory: job\.errorCategory,/);
});

test("Whole page containers report how many frames they hold, so batches are sized by frames", async () => {
  const { pageSectionSummary, frameCount, tree } = await loadPluginCode(() => []);
  const summary = pageSectionSummary();
  assert.deepEqual(summary.map((item) => [item.id, item.frames]), [
    [tree.sectionA.id, 6],
    [tree.sectionB.id, 1],
    [tree.loose.id, 1],
  ]);
  const frame = (extra = {}) => ({ type: "FRAME", ...extra });
  assert.equal(frameCount(frame()), 1);
  assert.equal(frameCount({ type: "SECTION", children: [] }), 1, "an empty section still counts as one");
  assert.equal(frameCount({
    type: "SECTION",
    children: [frame(), frame({ visible: false }), { type: "TEXT" }, { type: "SECTION", children: [frame(), { type: "INSTANCE" }] }],
  }), 3, "hidden frames and non-frames are skipped; nested sections add up");
  let deep = { type: "SECTION", children: [frame()] };
  for (let i = 0; i < 8; i++) deep = { type: "SECTION", children: [deep] };
  assert.equal(frameCount(deep), 1, "the walk stops a few levels down instead of recursing forever");
});

test("the plugin sends the Whole page list with every selection change", async () => {
  const code = await readFile(new URL("../figma-plugin/code.js", import.meta.url), "utf8");
  assert.match(
    code,
    /figma\.on\("selectionchange"[\s\S]*?pageSectionSummary\(\)[\s\S]*?type: "selection", selection: selectionSummary\(\), pageSections/,
  );
});

