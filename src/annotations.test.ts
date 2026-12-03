import assert from "node:assert/strict";
import test from "node:test";
import {
  annotationCategoryFromChecks,
  stageAnnotations,
  stableFindingId,
  validateAnnotationDraft,
} from "./annotations.js";

const draft = {
  finding_id: "flow-empty-state-explains-next-step",
  node_id: "12:34",
  message: "Explain how to recover from this empty state.",
  severity: "medium" as const,
  category: "flow" as const,
};

test("staging validates current annotatable anchors and normalizes deterministic finding IDs", async () => {
  const pending = await stageAnnotations({
    async getNodes(_fileKey, ids) {
      return { nodes: Object.fromEntries(ids.map((id) => [id, { document: { id, type: "FRAME" } }])) };
    },
  }, "file-key", [draft]);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].finding_id, stableFindingId(draft));
  assert.equal(pending[0].message, draft.message);
});

test("issue identity survives a finding wording change", () => {
  const first = validateAnnotationDraft({ ...draft, issue_key: "empty-state-recovery" });
  const reworded = validateAnnotationDraft({
    ...draft, issue_key: "empty-state-recovery",
    message: "Add a clear next step to the empty state.",
  });
  assert.notEqual(first.finding_id, reworded.finding_id);
  assert.equal(first.issue_key, reworded.issue_key);
  assert.throws(() => validateAnnotationDraft({ ...draft, issue_key: "" }), /issue_key/);
});

test("staging rejects stale and non-annotatable anchors before any plugin apply", async () => {
  await assert.rejects(
    stageAnnotations({ async getNodes() { return { nodes: {} }; } }, "file-key", [draft]),
    /no longer exists/,
  );
  await assert.rejects(
    stageAnnotations({
    async getNodes() { return { nodes: { "12:34": { document: { id: "12:34", type: "GROUP" } } } }; },
    }, "file-key", [draft]),
    /cannot hold an annotation/,
  );
});

test("staging category mapping uses the supported review categories", () => {
  assert.equal(annotationCategoryFromChecks(["copy_check"]), "copy");
  assert.equal(annotationCategoryFromChecks(["flow_hierarchy_check"]), "flow");
  assert.equal(annotationCategoryFromChecks(["custom_check"]), "custom");
  assert.equal(annotationCategoryFromChecks(["custom_check", "copy_check"]), "copy");
  assert.equal(annotationCategoryFromChecks(["unknown"]), "general");
});

test("custom findings stage on current anchors with a stable criterion identity", async () => {
  const custom = { ...draft, category: "custom" as const, issue_key: "destructive-action-consequence" };
  const [pending] = await stageAnnotations({
    async getNodes() { return { nodes: { "12:34": { document: { id: "12:34", type: "FRAME" } } } }; },
  }, "File123", [custom]);
  assert.equal(pending.category, "custom");
  assert.equal(pending.issue_key, "destructive-action-consequence");
  assert.equal(pending.node_id, "12:34");
});

test("staging keeps priority in metadata and removes legacy visible prefixes", () => {
  const cases = [
    ["[Medium-Priority] Tool counts conflict. Show one total everywhere.", "Tool counts conflict. Show one total everywhere."],
    ["[Design check · v0.7] [High-Priority] ❓ Is this state deferred or missing?", "❓ Is this state deferred or missing?"],
    ["nitpick: Align the icon with the label.", "Align the icon with the label."],
  ] as const;

  for (const [message, expected] of cases) {
    assert.equal(validateAnnotationDraft({ ...draft, message }).message, expected);
  }

  assert.equal(
    stableFindingId({ ...draft, message: "[Medium-Priority] Tool counts conflict." }),
    stableFindingId({ ...draft, message: "Tool counts conflict." }),
    "legacy and current message formats should deduplicate",
  );
});
