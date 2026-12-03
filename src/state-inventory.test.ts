import assert from "node:assert/strict";
import test from "node:test";
import { buildStateInventory } from "./state-inventory.js";
import type { EvidenceScope, SimplifiedNode } from "./types.js";

function scope(nodes: SimplifiedNode[], truncated = 0): EvidenceScope {
  return { id: "section", name: "Authentication", nodes, truncated };
}

test("State inventory separates rule evidence from screens and groups drawn state families", () => {
  const result = buildStateInventory([scope([
    { id: "section", name: "Authentication", type: "SECTION", parentId: null },
    { id: "rule", name: "Rule", type: "FRAME", parentId: "section" },
    { id: "rule-text", name: "Requirement", type: "TEXT", parentId: "rule", text: "When at least one app failed to auth, show partial connection" },
    { id: "partial", name: "Connect apps - partial", type: "FRAME", parentId: "section" },
    { id: "partial-copy", name: "Message", type: "TEXT", parentId: "partial", text: "Not all apps are connected" },
    { id: "default", name: "Connect apps - default", type: "FRAME", parentId: "section" },
    { id: "default-copy", name: "Message", type: "TEXT", parentId: "default", text: "Connect your apps" },
  ])]);

  assert.equal(result.summary.complete, true);
  assert.equal(result.summary.screens, 2);
  assert.equal(result.summary.contextBlocks, 1);
  assert.equal(result.contextEvidence[0].requirementLike, true);
  assert.equal(result.contextEvidence[0].texts[0].occurrences[0].nodeId, "rule-text");
  assert.ok("mechanicalSignals" in result);
  assert.equal(result.mechanicalSignals.drawnStateFamilyCandidates.length, 1);
  assert.equal(result.mechanicalSignals.partialOrFailureStates[0].id, "partial");
  assert.equal(result.mechanicalSignals.candidateOnly, true);
});

test("State full detail preserves authorship, anchors, annotations, variants, and loss accounting", () => {
  const result = buildStateInventory([scope([
    { id: "section", name: "Authentication", type: "SECTION", parentId: null, annotations: ["Illustrative provider"] },
    { id: "screen", name: "OAuth error", type: "FRAME", parentId: "section" },
    { id: "button", name: "Button", type: "INSTANCE", parentId: "screen", component: { name: "Button", variant: "Text=Retry, State=Default" } },
    { id: "copy-a", name: "Label", type: "TEXT", parentId: "button", text: "Retry", inInstance: true },
    { id: "copy-b", name: "Label", type: "TEXT", parentId: "button", text: "Retry", inInstance: true, overridden: true },
    { id: "loose", name: "Working note", type: "TEXT", parentId: "section", text: "Ignore", looseObject: true },
  ])], "full", 1);

  assert.ok("screens" in result);
  assert.equal(result.summary.omittedLoose, 1);
  assert.equal(result.screens?.[0].texts[0].occurrenceCount, 2);
  assert.equal(result.screens?.[0].texts[0].occurrences.length, 1);
  assert.equal(result.screens?.[0].texts[0].occurrencesOmitted, 1);
  assert.equal(result.screens?.[0].texts[0].occurrences[0].source, "component-context");
  assert.deepEqual(result.screens?.[0].texts[0].occurrences[0].annotations, ["Illustrative provider"]);
  assert.equal(result.screens?.[0].controls[0].variant, "Text=Retry, State=Default");
  assert.equal("screenIndex" in result, false);
  assert.equal("mechanicalSignals" in result, false);
});

test("State signals external, destructive, and validation evidence without declaring defects", () => {
  const result = buildStateInventory([scope([
    { id: "section", name: "Authentication", type: "SECTION", parentId: null },
    { id: "external", name: "External OAuth", type: "FRAME", parentId: "section" },
    { id: "external-copy", name: "Note", type: "TEXT", parentId: "external", text: "Continue in Google; the window closes on return" },
    { id: "disconnect", name: "Disconnect confirmation", type: "FRAME", parentId: "section" },
    { id: "disconnect-copy", name: "Body", type: "TEXT", parentId: "disconnect", text: "Disconnect Gmail and reauthorize later" },
    { id: "invalid", name: "Login invalid", type: "FRAME", parentId: "section" },
    { id: "invalid-copy", name: "Error", type: "TEXT", parentId: "invalid", text: "Invalid email or password" },
  ])]);

  assert.ok("mechanicalSignals" in result);
  assert.equal(result.mechanicalSignals.externalProviderHandoffs.length, 1);
  assert.equal(result.mechanicalSignals.destructiveConfirmations.length, 1);
  assert.equal(result.mechanicalSignals.validationEvidence.length, 1);
  assert.equal(result.mechanicalSignals.candidateOnly, true);
  assert.equal(Object.hasOwn(result.mechanicalSignals, "missingStates"), false);
});

test("a truncated State scope can never claim complete coverage", () => {
  const result = buildStateInventory([scope([
    { id: "screen", name: "Screen", type: "FRAME", parentId: null },
  ], 4)]);
  assert.equal(result.summary.complete, false);
  assert.equal(result.summary.truncatedNodes, 4);
});

test("State inventory excludes instance-internal component roots from the screen matrix", () => {
  const result = buildStateInventory([scope([
    { id: "section", name: "Authentication", type: "SECTION", parentId: null },
    { id: "screen", name: "Login", type: "FRAME", parentId: "section" },
    { id: "instance", name: "Shell", type: "INSTANCE", parentId: "screen", component: { name: "Shell" } },
    { id: "I1;2", name: "Content", type: "COMPONENT", parentId: "instance", inInstance: true },
    { id: "copy", name: "Title", type: "TEXT", parentId: "I1;2", text: "Log in", inInstance: true },
  ])]);
  assert.ok("screenIndex" in result);
  assert.deepEqual(result.screenIndex.map((screen) => screen.id), ["screen"]);
});
