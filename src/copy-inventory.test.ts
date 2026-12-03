import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCopyInventory,
  sliceCopyInventoryScope,
} from "./copy-inventory.js";
import type { EvidenceScope, SimplifiedNode } from "./types.js";

function scope(nodes: SimplifiedNode[], truncated = 0) {
  return { id: "S:1", name: "Create flow", nodes, truncated };
}

test("keeps local and overridden copy authored while separating pristine instance context", () => {
  const result = buildCopyInventory([scope([
    { id: "S:1", name: "Create flow", type: "SECTION", parentId: null },
    { id: "F:1", name: "Empty state", type: "FRAME", parentId: "S:1" },
    { id: "T:1", name: "Title", type: "TEXT", parentId: "F:1", text: "Add tool" },
    { id: "I:1", name: "Button", type: "INSTANCE", parentId: "F:1", component: { name: "Button" } },
    { id: "T:2", name: "Label", type: "TEXT", parentId: "I:1", text: "Submit", inInstance: true },
    { id: "T:3", name: "Label", type: "TEXT", parentId: "I:1", text: "ADd", inInstance: true, overridden: true, overriddenFields: ["characters"] },
  ])]);
  assert.deepEqual(result.authoredStrings.map((item) => item.text), ["Add tool", "ADd"]);
  assert.deepEqual(result.instanceSpecificStrings.map((item) => item.text), ["Submit"]);
  assert.deepEqual(result.componentContextStrings, []);
  assert.equal(result.summary.authoredOccurrences, 2);
  assert.equal(result.summary.componentContextOccurrences, 1);
  assert.equal(result.authoredStrings[1].occurrences[0].authorship, "overridden-instance-text");
});

test("deduplicates exact strings without losing occurrence counts or frame anchors", () => {
  const result = buildCopyInventory([scope([
    { id: "S:1", name: "Create flow", type: "SECTION", parentId: null },
    { id: "F:1", name: "Step 1", type: "FRAME", parentId: "S:1" },
    { id: "T:1", name: "Heading", type: "TEXT", parentId: "F:1", text: "Create server" },
    { id: "F:2", name: "Step 2", type: "FRAME", parentId: "S:1" },
    { id: "T:2", name: "Heading", type: "TEXT", parentId: "F:2", text: "Create server" },
    { id: "F:3", name: "Step 3", type: "FRAME", parentId: "S:1" },
    { id: "T:3", name: "Heading", type: "TEXT", parentId: "F:3", text: "Create server" },
  ])], 2);
  const group = result.authoredStrings[0];
  assert.equal(group.occurrenceCount, 3);
  assert.equal(group.occurrences.length, 2);
  assert.equal(group.occurrencesOmitted, 1);
  assert.deepEqual(group.occurrences.map((item) => item.frameName), ["Step 1", "Step 2"]);
});

test("keeps the same text independently when it is authored and component context", () => {
  const result = buildCopyInventory([scope([
    { id: "F:1", name: "Screen", type: "FRAME", parentId: null },
    { id: "T:1", name: "Local", type: "TEXT", parentId: "F:1", text: "Search" },
    { id: "I:1", name: "Input", type: "INSTANCE", parentId: "F:1", component: { name: "Search input" } },
    { id: "T:2", name: "Default", type: "TEXT", parentId: "I:1", text: "Search", inInstance: true },
  ])]);
  assert.equal(result.authoredStrings[0].text, "Search");
  assert.equal(result.instanceSpecificStrings[0].text, "Search");
});

test("rare instance strings stay review candidates while repeated defaults remain context", () => {
  const nodes: SimplifiedNode[] = [
    { id: "F:1", name: "Screen", type: "FRAME", parentId: null },
    { id: "I:1", name: "Rare", type: "INSTANCE", parentId: "F:1", component: { name: "Badge" } },
    { id: "T:1", name: "Rare label", type: "TEXT", parentId: "I:1", text: "Invalid recipe", inInstance: true },
  ];
  for (let i = 0; i < 4; i++) {
    nodes.push(
      { id: `I:D${i}`, name: "Default", type: "INSTANCE", parentId: "F:1", component: { name: "Input" } },
      { id: `T:D${i}`, name: "Default label", type: "TEXT", parentId: `I:D${i}`, text: "Display summary", inInstance: true },
    );
  }
  const result = buildCopyInventory([scope(nodes)]);
  assert.deepEqual(result.instanceSpecificStrings.map((item) => item.text), ["Invalid recipe"]);
  assert.deepEqual(result.componentContextStrings.map((item) => item.text), ["Display summary"]);
  assert.equal(result.componentContextStrings[0].occurrenceCount, 4);
});

test("surfaces mechanical candidates without turning them into verdicts", () => {
  const nodes: SimplifiedNode[] = [
    { id: "F:1", name: "Screen A", type: "FRAME", parentId: null },
    { id: "T:1", name: "Link", type: "TEXT", parentId: "F:1", text: "Learn more" },
    { id: "T:2", name: "Search", type: "TEXT", parentId: "F:1", text: "Search MCP Servers" },
    { id: "T:3", name: "Search sibling", type: "TEXT", parentId: "F:1", text: "Search MCP servers" },
    { id: "T:DT1", name: "Started", type: "TEXT", parentId: "F:1", text: "Started at May 17, 2026 02:33:42PM (PDT)" },
    { id: "T:DT2", name: "Canonical", type: "TEXT", parentId: "F:1", text: "Jun 10, 2026, 4:09:25 PM PDT" },
    { id: "I:1", name: "Status", type: "INSTANCE", parentId: "F:1", component: { name: "Status" } },
    { id: "T:4", name: "Invalid", type: "TEXT", parentId: "I:1", text: "Invalid recipe", inInstance: true },
  ];
  for (let i = 0; i < 4; i++) {
    nodes.push(
      { id: `I:S${i}`, name: "Status", type: "INSTANCE", parentId: "F:1", component: { name: "Status" } },
      { id: `T:S${i}`, name: "Inactive", type: "TEXT", parentId: `I:S${i}`, text: "Inactive recipe", inInstance: true },
    );
  }
  const result = buildCopyInventory([scope(nodes)]);
  assert.deepEqual(
    Object.keys(result).slice(0, 2),
    ["summary", "mechanicalSignals"],
    "deterministic leads must survive the readable head of oversized tool results",
  );
  assert.equal(result.mechanicalSignals.candidateOnly, true);
  assert.deepEqual(
    result.mechanicalSignals.genericStandaloneLabels.map((item) => item.text),
    ["Learn more"],
  );
  assert.deepEqual(
    result.mechanicalSignals.caseVariants[0].variants.map((item) => item.text),
    ["Search MCP Servers", "Search MCP servers"],
  );
  assert.deepEqual(result.mechanicalSignals.statusTermVariants[0].terms, ["invalid", "inactive"]);
  assert.deepEqual(
    result.mechanicalSignals.statusTermVariants[0].variants.map((item) => item.sources[0]),
    ["instance-specific", "component-context"],
  );
  assert.deepEqual(result.mechanicalSignals.dateTimeFormatCandidates, [{
    text: "Started at May 17, 2026 02:33:42PM (PDT)",
    sources: ["authored"],
    occurrenceCount: 1,
    occurrences: [{ nodeId: "T:DT1", frameId: "F:1", frameName: "Screen A" }],
    violations: [
      "missing-comma-before-time",
      "leading-zero-hour",
      "missing-space-before-meridiem",
      "parenthesized-time-zone",
    ],
    canonicalFormat: "Jun 10, 2026, 4:09:25 PM PDT",
  }]);
});

test("propagates ancestor annotations and excludes loose, blank, and excluded-library text", () => {
  const result = buildCopyInventory([scope([
    { id: "S:1", name: "Scope", type: "SECTION", parentId: null, annotations: ["Draft copy is illustrative"] },
    { id: "F:1", name: "Screen", type: "FRAME", parentId: "S:1" },
    { id: "T:1", name: "Body", type: "TEXT", parentId: "F:1", text: "Description" },
    { id: "T:2", name: "Blank", type: "TEXT", parentId: "F:1", text: "   " },
    { id: "T:3", name: "Note", type: "TEXT", parentId: "S:1", text: "Working note", looseObject: true },
    { id: "I:1", name: "Spec", type: "INSTANCE", parentId: "F:1", component: { name: "Spec", excluded: true } },
    { id: "T:4", name: "Spec label", type: "TEXT", parentId: "I:1", text: "Spacing", inInstance: true },
  ], 7)]);
  assert.deepEqual(result.authoredStrings[0].occurrences[0].annotations, ["Draft copy is illustrative"]);
  assert.equal(result.summary.omittedBlank, 1);
  assert.equal(result.summary.omittedLoose, 1);
  assert.equal(result.summary.omittedExcludedComponent, 1);
  assert.equal(result.summary.truncatedNodes, 7);
  assert.equal(result.summary.complete, false);
});

test("slices a complete cached section into a focused subtree with ancestor context", () => {
  const source: EvidenceScope = {
    id: "section",
    name: "Section",
    nodes: [
      { id: "section", name: "Section", type: "SECTION", parentId: null, annotations: ["section intent"] },
      { id: "frame-a", parentId: "section", name: "A", type: "FRAME" },
      { id: "text-a", parentId: "frame-a", name: "Label", type: "TEXT", text: "Add tool" },
      { id: "frame-b", parentId: "section", name: "B", type: "FRAME" },
      { id: "text-b", parentId: "frame-b", name: "Label", type: "TEXT", text: "Remove tool" },
    ],
    truncated: 0,
  };
  const sliced = sliceCopyInventoryScope(source, "frame-a");
  assert.equal(sliced?.id, "frame-a");
  assert.deepEqual(sliced?.nodes.map((node) => node.id), ["section", "frame-a", "text-a"]);
  const inventory = buildCopyInventory([sliced!]);
  assert.deepEqual(inventory.authoredStrings.map((item) => item.text), ["Add tool"]);
  assert.deepEqual(inventory.authoredStrings[0].occurrences[0].annotations, ["section intent"]);
});

test("never slices a truncated cached root", () => {
  assert.equal(sliceCopyInventoryScope({
    id: "section", name: "Section", truncated: 1,
    nodes: [{ id: "section", name: "Section", type: "SECTION", parentId: null }],
  }, "section"), null);
});
