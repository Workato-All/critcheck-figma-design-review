import test from "node:test";
import assert from "node:assert/strict";
import { buildFlowInventory } from "./flow-inventory.js";
import type { EvidenceScope, SimplifiedNode } from "./types.js";

function scope(nodes: SimplifiedNode[], truncated = 0): EvidenceScope {
  return { id: "section", name: "Flow", nodes, truncated };
}

test("indexes every screen while keeping annotations and high-signal text in the compact head", () => {
  const inventory = buildFlowInventory([scope([
    { id: "section", name: "Flow", type: "SECTION", parentId: null },
    { id: "frame-a", name: "Empty", type: "FRAME", parentId: "section" },
    { id: "text-a", name: "Message", type: "TEXT", parentId: "frame-a", text: "No assets in this project" },
    { id: "button-a", name: "Select tools", type: "INSTANCE", parentId: "frame-a", component: { name: "Button", variant: "State=Disabled" } },
    { id: "frame-b", name: "Settings", type: "FRAME", parentId: "section" },
    { id: "text-b", name: "Header", type: "TEXT", parentId: "frame-b", text: "Activate endpoint", annotations: ["Cannot activate until errors are fixed"] },
  ])]);

  assert.equal(inventory.summary.complete, true);
  assert.equal(inventory.summary.screens, 2);
  assert.equal(inventory.summary.detail, "index");
  assert.equal(inventory.mechanicalSignals.candidateOnly, true);
  assert.equal("screens" in inventory, false);
  assert.deepEqual(inventory.screenIndex![0].textPreview, ["No assets in this project"]);
  assert.equal(inventory.screenIndex![0].controlPreview[0].variant, "State=Disabled");
  assert.deepEqual(inventory.screenIndex![1].annotations[0].labels, ["Cannot activate until errors are fixed"]);
});

test("surfaces consequence-sensitive confirmation families for cross-screen comparison", () => {
  const inventory = buildFlowInventory([scope([
    { id: "section", name: "Flow", type: "SECTION", parentId: null },
    { id: "frame-a", name: "Remove A", type: "FRAME", parentId: "section" },
    { id: "a-title", name: "Title", type: "TEXT", parentId: "frame-a", text: "Remove tools?" },
    { id: "a-body", name: "Body", type: "TEXT", parentId: "frame-a", text: "You can add them again later." },
    { id: "frame-b", name: "Remove B", type: "FRAME", parentId: "section" },
    { id: "b-title", name: "Title", type: "TEXT", parentId: "frame-b", text: "Remove selected tools?" },
    { id: "b-body", name: "Body", type: "TEXT", parentId: "frame-b", text: "This cannot be undone." },
  ])]);
  const signals = inventory.mechanicalSignals.consequenceSensitiveConfirmations;
  assert.equal(signals.length, 2);
  assert.deepEqual(signals[0].contextTexts, ["Remove tools?", "You can add them again later."]);
  assert.deepEqual(signals[1].contextTexts, ["Remove selected tools?", "This cannot be undone."]);
});

test("surfaces blocked-recovery candidates without declaring them defects", () => {
  const inventory = buildFlowInventory([scope([
    { id: "section", name: "Flow", type: "SECTION", parentId: null },
    { id: "frame-a", name: "No assets", type: "FRAME", parentId: "section" },
    { id: "empty", name: "Empty message", type: "TEXT", parentId: "frame-a", text: "We didn’t find any assets in this project" },
    { id: "instruction", name: "Instruction", type: "TEXT", parentId: "frame-a", text: "Create the assets and add them to your project" },
    { id: "disabled", name: "Button", type: "INSTANCE", parentId: "frame-a", component: { name: "Button", variant: "Text=Select tools, State=Disabled" } },
  ])]);

  const candidates = inventory.mechanicalSignals.blockedRecoveryCandidates;
  assert.equal(candidates.length, 1);
  assert.deepEqual(candidates[0].emptyStateTexts, ["We didn’t find any assets in this project"]);
  assert.equal(candidates[0].disabledControls[0].label, "Select tools");
  assert.equal(inventory.mechanicalSignals.candidateOnly, true);
});

test("surfaces an enabled action that contradicts explicit blocking copy on its common instance", () => {
  const inventory = buildFlowInventory([scope([
    { id: "section", name: "Flow", type: "SECTION", parentId: null },
    { id: "frame", name: "Settings", type: "FRAME", parentId: "section" },
    { id: "header", name: "Endpoint header", type: "INSTANCE", parentId: "frame", component: { name: "Endpoint header" } },
    { id: "activate", name: "activate", type: "INSTANCE", parentId: "header", component: { name: "Button", variant: "Text=Activate endpoint, state:=rest" } },
    { id: "notice", name: "Error notice", type: "INSTANCE", parentId: "header", component: { name: "Notification", variant: "appearance:=error" } },
    { id: "blocked", name: "Title", type: "TEXT", parentId: "notice", text: "We can't activate this endpoint until setup errors are fixed", inInstance: true },
    { id: "recovery", name: "Action", type: "TEXT", parentId: "notice", text: "Edit endpoint to fix errors", inInstance: true },
  ])]);

  const candidates = inventory.mechanicalSignals.actionStateContradictionCandidates;
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].anchorNodeId, "header");
  assert.equal(candidates[0].action, "activate");
  assert.equal(candidates[0].enabledActionControls[0].nodeId, "activate");
  assert.deepEqual(candidates[0].recoveryTexts, [
    { nodeId: "recovery", text: "Edit endpoint to fix errors" },
  ]);
});

test("surfaces navigation chrome for visual verification when a screen declares terminal redaction", () => {
  const inventory = buildFlowInventory([scope([
    { id: "section", name: "Flow", type: "SECTION", parentId: null },
    { id: "frame", name: "Removed detail", type: "FRAME", parentId: "section" },
    { id: "crumbs", name: "Breadcrumb", type: "INSTANCE", parentId: "frame", component: { name: "Breadcrumb" } },
    { id: "parent", name: "Item", type: "TEXT", parentId: "crumbs", text: "Conversations", inInstance: true },
    { id: "subject", name: "Item", type: "TEXT", parentId: "crumbs", text: "Security update", inInstance: true, overridden: true },
    { id: "title", name: "Title", type: "TEXT", parentId: "frame", text: "Content removed" },
  ])]);

  const candidates = inventory.mechanicalSignals.redactionChromeCandidates;
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].screenId, "frame");
  assert.deepEqual(candidates[0].terminalMarkers, [
    { nodeId: "title", nodeName: "Title", text: "Content removed" },
  ]);
  assert.deepEqual(candidates[0].chromeTexts.map((item) => item.text), [
    "Conversations",
    "Security update",
  ]);
  assert.deepEqual(candidates[0].chromeTexts[1].chromeContext, ["Breadcrumb"]);
});

test("does not treat a destructive action label as a terminal-redaction signal", () => {
  const inventory = buildFlowInventory([scope([
    { id: "frame", name: "Settings", type: "FRAME", parentId: null },
    { id: "nav", name: "Page header", type: "FRAME", parentId: "frame" },
    { id: "title", name: "Title", type: "TEXT", parentId: "nav", text: "Security update" },
    { id: "remove", name: "Button", type: "TEXT", parentId: "frame", text: "Remove content" },
  ])]);

  assert.deepEqual(inventory.mechanicalSignals.redactionChromeCandidates, []);
});

test("does not turn repeated identical masks in table rows into a global-chrome leak candidate", () => {
  const inventory = buildFlowInventory([scope([
    { id: "frame", name: "Removed conversations", type: "FRAME", parentId: null },
    { id: "nav", name: "Navigation", type: "INSTANCE", parentId: "frame", component: { name: "Navigation" } },
    { id: "nav-text", name: "Label", type: "TEXT", parentId: "nav", text: "Conversations", inInstance: true },
    ...[1, 2, 3, 4].map((n) => ({
      id: `row-${n}`,
      name: "Topic",
      type: "TEXT",
      parentId: "frame",
      text: "Content removed",
    })),
  ])]);

  assert.deepEqual(inventory.mechanicalSignals.redactionChromeCandidates, []);
});

test("does not call an explicitly disabled action contradictory", () => {
  const inventory = buildFlowInventory([scope([
    { id: "frame", name: "Settings", type: "FRAME", parentId: null },
    { id: "activate", name: "activate", type: "INSTANCE", parentId: "frame", component: { name: "Button", variant: "Text=Activate, state:=disabled" } },
    { id: "blocked", name: "Title", type: "TEXT", parentId: "frame", text: "We cannot activate this endpoint yet" },
  ])]);
  assert.deepEqual(inventory.mechanicalSignals.actionStateContradictionCandidates, []);
});

test("pairs destructive confirmation variants that promise different consequences", () => {
  const inventory = buildFlowInventory([scope([
    { id: "section", name: "Flow", type: "SECTION", parentId: null },
    { id: "frame-a", name: "Confirmation specs", type: "FRAME", parentId: "section" },
    { id: "dialog-a", name: "ConfirmationDialog", type: "INSTANCE", parentId: "frame-a", component: { name: "ConfirmationDialog", variant: "title=Remove this tool, description=The server can no longer call it, appearance=error" } },
    { id: "dialog-b", name: "ConfirmationDialog", type: "INSTANCE", parentId: "frame-a", component: { name: "ConfirmationDialog", variant: "title=Remove this tool, description=Add it again after fixing issues, appearance=error" } },
  ])]);

  const candidates = inventory.mechanicalSignals.differingDestructiveConfirmationVariants;
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].actionTitle, "Remove this tool");
  assert.deepEqual(
    candidates[0].variants.map((variant) => variant.description),
    ["The server can no longer call it", "Add it again after fixing issues"],
  );
});

test("full detail preserves authorship, inherited annotations, counts, and bounded anchors", () => {
  const inventory = buildFlowInventory([scope([
    { id: "section", name: "Flow", type: "SECTION", parentId: null, annotations: ["Illustrative data"] },
    { id: "frame", name: "Dialog", type: "FRAME", parentId: "section" },
    { id: "instance", name: "Button", type: "INSTANCE", parentId: "frame", component: { name: "Button" } },
    { id: "text-1", name: "Label", type: "TEXT", parentId: "instance", text: "Remove", inInstance: true },
    { id: "text-2", name: "Label", type: "TEXT", parentId: "instance", text: "Remove", inInstance: true, overridden: true },
    { id: "loose", name: "Note", type: "TEXT", parentId: "section", text: "Ignore", looseObject: true },
  ])], "full", 1);

  assert.equal(inventory.summary.omittedLoose, 1);
  assert.equal(inventory.screens?.[0].texts[0].occurrenceCount, 2);
  assert.equal(inventory.screens?.[0].texts[0].occurrences.length, 1);
  assert.equal(inventory.screens?.[0].texts[0].occurrencesOmitted, 1);
  assert.equal(inventory.screens?.[0].texts[0].occurrences[0].source, "component-context");
  assert.deepEqual(inventory.screens?.[0].texts[0].occurrences[0].annotations, ["Illustrative data"]);
});

test("a truncated Figma scope can never claim complete coverage", () => {
  const inventory = buildFlowInventory([scope([
    { id: "frame", name: "Screen", type: "FRAME", parentId: null },
  ], 7)]);
  assert.equal(inventory.summary.complete, false);
  assert.equal(inventory.summary.truncatedNodes, 7);
});
