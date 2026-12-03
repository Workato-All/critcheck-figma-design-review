import assert from "node:assert/strict";
import test from "node:test";
import {
  fileKeyFromFigmaUrl,
  filterResolvedFindings,
  filterReviewedFindings,
  validateResolvedFindings,
  validateReviewedDecisions,
} from "./reviewed-decisions.mjs";

const figmaUrl = "https://www.figma.com/design/File123/Test";

test("the review file key uses the exact HTTPS Figma host and the selected branch", () => {
  assert.equal(fileKeyFromFigmaUrl("https://www.figma.com/design/MainFile/Name/branch/BranchFile/Name"), "BranchFile");
  for (const url of ["http://figma.com/design/File123/Test", "https://figma.com.attacker.invalid/design/File123/Test", "https://user:pass@figma.com/design/File123/Test", "https://figma.com/design/File123/Test/branch/"]) {
    assert.throws(() => fileKeyFromFigmaUrl(url));
  }
});
const decision = {
  file_key: "File123", node_id: "12:34", category: "copy",
  issue_key: "action-label-capitalization", reason: "Product term is intentionally lowercase",
  message: "Change this label to title case",
};

test("a reworded finding for the same issue stays suppressed without hiding a different issue", () => {
  const reviewed = validateReviewedDecisions([decision], figmaUrl);
  const findings = [
    { finding_id: "new-message-hash", node_id: "12:34", category: "copy", issue_key: "action-label-capitalization", message: "Use title case here" },
    { finding_id: "another-issue", node_id: "12:34", category: "copy", issue_key: "missing-error-guidance", message: "Add recovery guidance" },
    { finding_id: "another-check", node_id: "12:34", category: "flow", issue_key: "action-label-capitalization" },
    { finding_id: "another-layer", node_id: "12:35", category: "copy", issue_key: "action-label-capitalization" },
  ];
  assert.deepEqual(filterReviewedFindings(findings, reviewed, "File123").map((item) => item.finding_id), [
    "another-issue", "another-check", "another-layer",
  ]);
  assert.equal(filterReviewedFindings(findings, [], "File123").length, 4, "Undo restores eligibility");
  assert.equal(filterReviewedFindings(findings, reviewed, "OtherFile").length, 4);
});

test("reviewed decisions reject cross-file and malformed identities", () => {
  assert.equal(fileKeyFromFigmaUrl(figmaUrl), "File123");
  assert.throws(() => validateReviewedDecisions([{ ...decision, file_key: "OtherFile" }], figmaUrl), /outside this file/);
  assert.throws(() => validateReviewedDecisions([{ ...decision, issue_key: "" }], figmaUrl), /invalid identity/);
  assert.throws(() => validateReviewedDecisions({ ...decision }, figmaUrl), /must be an array/);
});

test("rejecting a custom criterion suppresses its reworded issue while keeping other criteria eligible", () => {
  const reviewed = validateReviewedDecisions([{ ...decision, category: "custom", issue_key: "destructive-action-consequence" }], figmaUrl);
  const findings = [
    { finding_id: "reworded-custom", node_id: "12:34", category: "custom", issue_key: "destructive-action-consequence", message: "Explain the deletion consequence" },
    { finding_id: "other-criterion", node_id: "12:34", category: "custom", issue_key: "destructive-action-cancel" },
    { finding_id: "built-in-check", node_id: "12:34", category: "state", issue_key: "destructive-action-consequence" },
  ];
  assert.deepEqual(filterReviewedFindings(findings, reviewed, "File123").map(item => item.finding_id), ["other-criterion", "built-in-check"]);
  assert.equal(filterReviewedFindings(findings, [], "File123").length, 3);
});

test("a resolved issue stays held back on the next run, even when reworded", () => {
  const resolved = validateResolvedFindings([
    { file_key: "File123", node_id: "12:34", finding_id: "dc-handled", check: "copy", issue_key: "missing-error-guidance" },
    // Older records carry no check or issue key: only the exact finding matches.
    { file_key: "File123", node_id: "12:40", finding_id: "dc-legacy-handled" },
  ], figmaUrl);
  const findings = [
    { finding_id: "dc-reworded", node_id: "12:34", category: "copy", issue_key: "missing-error-guidance" },
    { finding_id: "dc-handled", node_id: "12:34", category: "copy", issue_key: "missing-error-guidance" },
    { finding_id: "dc-legacy-handled", node_id: "12:40", category: "copy", issue_key: "vague-button-label" },
    { finding_id: "dc-other-issue", node_id: "12:34", category: "copy", issue_key: "action-label-capitalization" },
    { finding_id: "dc-other-check", node_id: "12:34", category: "state", issue_key: "missing-error-guidance" },
    { finding_id: "dc-other-layer", node_id: "12:35", category: "copy", issue_key: "missing-error-guidance" },
  ];
  assert.deepEqual(filterResolvedFindings(findings, resolved, "File123").map((item) => item.finding_id), [
    "dc-other-issue", "dc-other-check", "dc-other-layer",
  ]);
  assert.equal(filterResolvedFindings(findings, [], "File123").length, 6, "Restore makes the issue eligible again");
  assert.equal(filterResolvedFindings(findings, resolved, "OtherFile").length, 6);
});

test("a legacy key carried by the reviewer is held back under whatever check it ran", () => {
  const reviewed = validateReviewedDecisions([{
    ...decision, category: "general", issue_key: "legacy-dc-abc123", finding_id: "dc-abc123",
  }], figmaUrl);
  const findings = [
    { finding_id: "dc-reworded", node_id: "12:34", category: "copy", issue_key: "legacy-dc-abc123" },
    { finding_id: "dc-other-layer", node_id: "12:35", category: "copy", issue_key: "legacy-dc-abc123" },
    { finding_id: "dc-real-key", node_id: "12:34", category: "copy", issue_key: "action-label-capitalization" },
  ];
  assert.deepEqual(filterReviewedFindings(findings, reviewed, "File123").map((item) => item.finding_id), [
    "dc-other-layer", "dc-real-key",
  ]);
  const resolved = validateResolvedFindings([
    { file_key: "File123", node_id: "12:34", finding_id: "dc-abc123", issue_key: "legacy-dc-abc123" },
  ], figmaUrl);
  assert.deepEqual(filterResolvedFindings(findings, resolved, "File123").map((item) => item.finding_id), [
    "dc-other-layer", "dc-real-key",
  ]);
});
