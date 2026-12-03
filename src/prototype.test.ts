import test from "node:test";
import assert from "node:assert/strict";
import { buildPrototypeGraph } from "./prototype.js";
import type { FigmaNode } from "./types.js";

const button = (id: string, destinationId: string): FigmaNode => ({
  id,
  name: `Button ${id}`,
  type: "INSTANCE",
  reactions: [
    {
      trigger: { type: "ON_CLICK" },
      action: { type: "NODE", navigation: "NAVIGATE", destinationId },
    },
  ],
});
test("builds a reachable screen graph from starts and element reactions", () => {
  const page: FigmaNode = {
    id: "0:1",
    name: "Flow",
    type: "CANVAS",
    flowStartingPoints: [{ nodeId: "1:1", name: "Main flow" }],
    children: [
      { id: "1:1", name: "Start", type: "FRAME", children: [button("1:2", "2:1")] },
      { id: "2:1", name: "Done", type: "FRAME" },
      { id: "3:1", name: "Orphan", type: "FRAME" },
    ],
  };
  const graph = buildPrototypeGraph(page);
  assert.deepEqual(graph.reachableScreenIds, ["1:1", "2:1"]);
  assert.deepEqual(graph.unreachableScreenIds, ["3:1"]);
  assert.deepEqual(graph.screensWithoutOutgoingTransitions.sort(), ["2:1", "3:1"]);
  assert.equal(graph.edges[0].sourceNodeId, "1:2");
  assert.equal(graph.edges[0].sourceScreenId, "1:1");
  assert.equal(graph.edges[0].destinationScreenId, "2:1");
});

test("retains BACK/URL actions without mislabeling them as dead ends", () => {
  const page: FigmaNode = {
    id: "0:1",
    name: "Flow",
    type: "CANVAS",
    children: [
      {
        id: "1:1",
        name: "Details",
        type: "FRAME",
        children: [
          {
            id: "1:2",
            name: "Back",
            type: "INSTANCE",
            reactions: [{ trigger: { type: "ON_CLICK" }, action: { type: "BACK" } }],
          },
        ],
      },
    ],
  };
  const graph = buildPrototypeGraph(page);
  assert.equal(graph.edges[0].action, "BACK");
  assert.equal(graph.edges[0].destinationNodeId, null);
  assert.deepEqual(graph.screensWithoutOutgoingTransitions, []);
});

test("scopes a page graph to section screens while retaining an external destination on the edge", () => {
  const page: FigmaNode = {
    id: "0:1",
    name: "Flow",
    type: "CANVAS",
    flowStartingPoints: [
      { nodeId: "1:1", name: "Scoped flow" },
      { nodeId: "3:1", name: "Other flow" },
    ],
    children: [
      {
        id: "S:1",
        name: "Review section",
        type: "SECTION",
        children: [
          { id: "1:1", name: "Start", type: "FRAME", children: [button("1:2", "2:1")] },
          { id: "2:1", name: "Done", type: "FRAME", children: [button("2:2", "3:1")] },
        ],
      },
      { id: "3:1", name: "Outside", type: "FRAME", children: [button("3:2", "1:1")] },
    ],
  };
  const graph = buildPrototypeGraph(page, "S:1");
  assert.deepEqual(graph.screens.map((screen) => screen.id), ["1:1", "2:1"]);
  assert.deepEqual(graph.startPoints.map((start) => start.nodeId), ["1:1"]);
  assert.deepEqual(graph.edges.map((edge) => edge.sourceScreenId), ["1:1", "2:1"]);
  assert.equal(graph.edges[1].destinationScreenId, "3:1");
  assert.deepEqual(graph.reachableScreenIds, ["1:1", "2:1"]);
  assert.equal(graph.summary.screens, 2);
});
