import assert from "node:assert/strict";
import test from "node:test";
import { buildSimplifyInventory } from "./simplify-inventory.js";
import type { EvidenceScope, SimplifiedNode } from "./types.js";

function scope(nodes: SimplifiedNode[], truncated = 0): EvidenceScope {
  return { id: "1:1", name: "Section", nodes, truncated };
}

test("Simplify inventory detects duplicate actions in one screen and repeated patterns across screens", () => {
  const nodes: SimplifiedNode[] = [
    { id: "1:1", name: "Section", type: "SECTION", parentId: null },
    { id: "2:1", name: "Stopped", type: "FRAME", parentId: "1:1" },
    { id: "2:2", name: "Button-Primary", type: "INSTANCE", parentId: "2:1", component: { name: "Button" } },
    { id: "2:3", name: "label", type: "TEXT", parentId: "2:2", text: "Switch connection", inInstance: true },
    { id: "2:4", name: "Button-Secondary", type: "INSTANCE", parentId: "2:1", component: { name: "Button" } },
    { id: "2:5", name: "label", type: "TEXT", parentId: "2:4", text: "Switch connection", inInstance: true },
    { id: "3:1", name: "Warning", type: "FRAME", parentId: "1:1" },
    { id: "3:2", name: "Button-Primary", type: "INSTANCE", parentId: "3:1", component: { name: "Button" } },
    { id: "3:3", name: "label", type: "TEXT", parentId: "3:2", text: "Switch connection", inInstance: true },
  ];

  const result = buildSimplifyInventory([scope(nodes)], "full");
  assert.equal(result.summary.complete, true);
  assert.equal(result.summary.screens, 2);
  assert.equal(result.mechanicalSignals.duplicateActionLabelsWithinScreen.length, 1);
  assert.equal(result.mechanicalSignals.duplicateActionLabelsWithinScreen[0].labelKey, "switch connection");
  assert.equal(result.mechanicalSignals.duplicateActionLabelsWithinScreen[0].occurrences.length, 2);
  assert.equal(result.mechanicalSignals.repeatedActionLabelsAcrossScreens.length, 1);
  assert.deepEqual(
    result.mechanicalSignals.repeatedActionLabelsAcrossScreens[0].screens.map((screen) => screen.screenId),
    ["2:1", "3:1"],
  );
});

test("Simplify inventory keeps one-field and repeated-input signals candidate-only", () => {
  const nodes: SimplifiedNode[] = [
    { id: "1:1", name: "Section", type: "SECTION", parentId: null },
    { id: "2:1", name: "Configure provider step", type: "FRAME", parentId: "1:1" },
    {
      id: "2:2",
      name: "Field",
      type: "INSTANCE",
      parentId: "2:1",
      component: { name: "Text input", variant: "Label=Provider name" },
    },
    { id: "3:1", name: "Create provider step", type: "FRAME", parentId: "1:1" },
    {
      id: "3:2",
      name: "Field",
      type: "INSTANCE",
      parentId: "3:1",
      component: { name: "Text input", variant: "Label=Provider name" },
    },
  ];

  const result = buildSimplifyInventory([scope(nodes)], "index");
  assert.equal(result.mechanicalSignals.candidateOnly, true);
  assert.equal(result.mechanicalSignals.singleFieldStepCandidates.length, 2);
  assert.equal(result.mechanicalSignals.repeatedInputLabelsAcrossScreens.length, 1);
});

test("Simplify inventory preserves explicit generation as pre-action state evidence", () => {
  const nodes: SimplifiedNode[] = [
    { id: "1:1", name: "Section", type: "SECTION", parentId: null },
    { id: "2:1", name: "Publish package", type: "FRAME", parentId: "1:1" },
    { id: "2:2", name: "label", type: "TEXT", parentId: "2:1", text: "Card description *" },
    { id: "2:3", name: "text-box", type: "FRAME", parentId: "2:1" },
    {
      id: "2:4",
      name: "Button",
      type: "INSTANCE",
      parentId: "2:1",
      component: { name: "Button", variant: "text=Generate, appearance=ai, state=rest" },
    },
    {
      id: "2:5",
      name: "AI helper",
      type: "TEXT",
      parentId: "2:1",
      text: "Generate a short description of this package for customers browsing the library.",
    },
  ];

  const result = buildSimplifyInventory([scope(nodes)], "index");
  const candidates = result.mechanicalSignals.actionDrivenStateCandidates;
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].candidateOnly, true);
  assert.deepEqual(candidates[0].action.labels, ["Generate"]);
  assert.deepEqual(candidates[0].targetFields.map((field) => field.nodeName), ["text-box"]);
  assert.deepEqual(candidates[0].targetTexts.map((text) => text.text), [
    "Card description *",
    "Generate a short description of this package for customers browsing the library.",
  ]);
});

test("Simplify inventory reports truncation and omits loose working material", () => {
  const nodes: SimplifiedNode[] = [
    { id: "1:1", name: "Section", type: "SECTION", parentId: null },
    { id: "2:1", name: "Screen", type: "FRAME", parentId: "1:1" },
    { id: "2:2", name: "Visible", type: "TEXT", parentId: "2:1", text: "Create provider" },
    { id: "4:1", name: "Working note", type: "TEXT", parentId: "1:1", text: "Remove this", looseObject: true },
  ];

  const result = buildSimplifyInventory([scope(nodes, 3)], "index");
  assert.equal(result.summary.complete, false);
  assert.equal(result.summary.truncatedNodes, 3);
  assert.equal(result.summary.omittedLoose, 1);
  assert.equal(result.screenIndex[0].uniqueTextStrings, 1);
});
