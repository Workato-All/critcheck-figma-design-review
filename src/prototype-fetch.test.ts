import test from "node:test";
import assert from "node:assert/strict";
import { readPrototypeCanvas } from "./prototype-fetch.js";

test("prototype page resolution uses shallow metadata and a chunkable page root", async () => {
  const calls: Array<{ method: string; ids?: string[]; depth?: number }> = [];
  const client = {
    async getFile(fileKey: string, depth?: number) {
      assert.equal(fileKey, "KEY");
      calls.push({ method: "getFile", depth });
      assert.equal(depth, 1);
      return {
        document: {
          children: [
            { id: "page-a", name: "A", type: "CANVAS" },
            { id: "page-b", name: "B", type: "CANVAS" },
          ],
        },
      };
    },
    async getNodes(_fileKey: string, ids: string[], depth?: number) {
      calls.push({ method: "getNodes", ids, depth });
      if (depth === 1) {
        return {
          nodes: {
            "page-a": { document: { id: "page-a", name: "A", type: "CANVAS", children: [] } },
            "page-b": {
              document: {
                id: "page-b",
                name: "B",
                type: "CANVAS",
                children: [{ id: "target", name: "Review section", type: "SECTION" }],
              },
            },
          },
        };
      }
      assert.deepEqual(ids, ["page-b"]);
      return {
        nodes: {
          "page-b": {
            document: {
              id: "page-b",
              name: "B",
              type: "CANVAS",
              children: [{ id: "target", name: "Review section", type: "SECTION" }],
            },
          },
        },
      };
    },
  };

  const result = await readPrototypeCanvas(client, "KEY", "target");

  assert.equal(result.canvas.id, "page-b");
  assert.equal(result.requestedNodeFound, true);
  assert.equal(result.strategy, "chunked-page-root");
  assert.deepEqual(calls, [
    { method: "getFile", depth: 1 },
    { method: "getNodes", ids: ["page-a", "page-b"], depth: 1 },
    { method: "getNodes", ids: ["page-b"], depth: undefined },
  ]);
});

test("prototype resolution searches a fully chunked page for nested URL nodes", async () => {
  const fullReads: string[] = [];
  const client = {
    async getFile() {
      return { document: { children: [{ id: "page", name: "Page", type: "CANVAS" }] } };
    },
    async getNodes(_fileKey: string, ids: string[], depth?: number) {
      if (depth === 1) {
        return { nodes: { page: { document: { id: "page", name: "Page", type: "CANVAS", children: [] } } } };
      }
      fullReads.push(ids[0]);
      return {
        nodes: {
          page: {
            document: {
              id: "page",
              name: "Page",
              type: "CANVAS",
              children: [{ id: "frame", name: "Frame", type: "FRAME", children: [{ id: "nested", name: "Nested", type: "INSTANCE" }] }],
            },
          },
        },
      };
    },
  };

  const result = await readPrototypeCanvas(client, "KEY", "nested");

  assert.equal(result.canvas.id, "page");
  assert.equal(result.requestedNodeFound, true);
  assert.deepEqual(fullReads, ["page"]);
});
