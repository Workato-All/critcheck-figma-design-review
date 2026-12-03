import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../figma-plugin/ui.html", import.meta.url), "utf8");

function uiFixture() {
  const elements = new Map(), restored = [], pending = [], posted = [];
  const context = {
    window: {}, console,
    state: { settings: {}, fileKey: "FileB" }, annState: { pageId: null, index: {} },
    hasReceivedInitialState: false, reviewHistory: [], lastSavedJob: null,
    poll: { timer: null, jobId: null, fileIdentity: null }, thread: { messages: [] },
    readyAnnotations: [], annotationsApplyInFlight: false,
    $: id => {
      if (!elements.has(id)) elements.set(id, { style: {}, value: "", setAttribute() {} });
      return elements.get(id);
    },
    applySelectedModes() {}, applyFontScale() {}, renderContext() {}, renderSelection() {}, renderMode() {},
    renderReviewOptionsSummary() {}, showFormTab() {}, defaultFormTab() {}, checkHealth() {}, showPanel() {},
    normaliseModes: modes => modes || [],
    post: message => posted.push(message),
    attachToJob: id => restored.push(id),
  };
  vm.createContext(context);
  vm.runInContext(html.slice(html.indexOf("function reviewFileKey("), html.indexOf("var applyingJobId =")), context);
  context.renderPendingAnnotations = items => pending.push(items);
  const start = html.indexOf("window.onmessage = function");
  vm.runInContext(html.slice(start, html.indexOf("\nfunction renderContext()", start)), context);
  const receive = (current, saved) => context.window.onmessage({ data: { pluginMessage: {
    type: "state", pageId: "1:1", pageName: "Page", fileName: "Same name", settings: {},
    ...current, lastJob: saved,
  } } });
  return { context, restored, pending, posted, receive };
}

test("saved jobs resume only when their canonical file identity matches", () => {
  const cases = [
    [{ fileKey: "FileB" }, { fileKey: "FileA" }, false],
    [{ fileKey: "FileB" }, { fileKey: "FileB" }, true],
    [{ fileUrl: "https://www.figma.com/design/FileB/name?node-id=1-1" }, { fileUrl: "https://figma.com/file/FileB/old-name" }, true],
    [{ fileUrl: "https://figma.com/design/Main/name/branch/BranchB" }, { fileKey: "Main" }, false],
    [{ fileUrl: "https://figma.com/design/Main/name/branch/BranchB" }, { fileKey: "BranchB" }, true],
    [{}, { fileName: "Same name" }, false],
  ];
  for (const [current, identity, expected] of cases) {
    const fixture = uiFixture();
    fixture.receive(current, { ...identity, jobId: "saved", pendingAnnotations: [{ finding_id: "old" }] });
    assert.equal(fixture.restored.length, expected ? 1 : 0, JSON.stringify(current));
    assert.equal(fixture.pending.length, expected ? 1 : 0);
    assert.equal(Boolean(fixture.context.lastSavedJob), expected);
  }
});

test("the UI checks identity again before sending annotations to Figma", () => {
  const { context, posted } = uiFixture();
  context.readyAnnotations = [{ finding_id: "dc-1", node_id: "10:1", category: "flow", issue_key: "missing-retry" }];
  context.poll.fileIdentity = { fileKey: "FileA" };
  context.poll.jobId = "job-from-A";
  context.applyPendingAnnotations();
  assert.equal(posted.length, 0);
  assert.equal(context.annotationsApplyInFlight, false);
  context.state.fileKey = "FileA";
  context.applyPendingAnnotations();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].fileKey, "FileA");
  assert.equal(posted[0].jobId, "job-from-A");
});

test("saving progress preserves the job's original file identity", () => {
  const { context, posted } = uiFixture();
  context.poll.fileIdentity = { fileKey: "FileA", fileName: "Original" };
  context.poll.jobId = "job-from-A";
  context.saveCurrentJob("job-from-A", ["copy_check"]);
  assert.equal(posted[0].job.fileKey, "FileA");
  assert.equal(posted[0].job.fileName, "Original");
});

test("Whole page sends all partition IDs received from the main plugin", () => {
  const fixture = uiFixture();
  const containers = [{ id: "2:1", type: "SECTION", frames: 14 }, { id: "3:1", type: "FRAME", frames: 1 }];
  fixture.receive({ fileKey: "FileB", pageSections: containers }, null);
  const context = fixture.context;
  vm.runInContext(html.slice(html.indexOf("function buildFigmaUrl()"), html.indexOf("// ---------- persistent conversation")), context);
  context.selectedScope = () => "page";
  context.selectedModes = () => ["copy_check"];
  context.selectedSeverityLevels = () => "all";
  context.CUSTOM_CHECK_MODE = "custom_check";
  const request = context.buildRequest();
  assert.deepEqual(Array.from(request.scopeNodeIds), ["2:1", "3:1"]);
  assert.equal(request.scopeStrategy, "page_sections");
  // Sizes go with the ids so the backend can batch by frames, not containers.
  assert.deepEqual({ ...request.scopeFrameCounts }, { "2:1": 14, "3:1": 1 });
});

test("a selection change refreshes the Whole page list, so new frames are not skipped", () => {
  const fixture = uiFixture();
  fixture.receive({ fileKey: "FileB", pageSections: [{ id: "2:1", type: "FRAME", frames: 1 }] }, null);
  const context = fixture.context;
  assert.deepEqual(Array.from(context.state.pageSections, (item) => item.id), ["2:1"]);
  context.window.onmessage({ data: { pluginMessage: {
    type: "selection",
    selection: [],
    pageSections: [{ id: "2:1", type: "FRAME", frames: 1 }, { id: "9:9", type: "FRAME", frames: 1 }],
  } } });
  assert.deepEqual(Array.from(context.state.pageSections, (item) => item.id), ["2:1", "9:9"]);
  // A selection message from an older plugin build carries no list: keep the one we have.
  context.window.onmessage({ data: { pluginMessage: { type: "selection", selection: [] } } });
  assert.equal(context.state.pageSections.length, 2);
});
