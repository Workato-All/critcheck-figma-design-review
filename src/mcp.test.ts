import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function withMcp(run: (client: Client) => Promise<void>, extraEnv: Record<string, string> = {}, cwd = root) {
  const client = new Client({ name: "regression-test", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", pathToFileURL(join(root, "scripts/test-fixtures/mock-figma.mjs")).href, join(root, "dist/index.js")],
    cwd,
    env: { FIGMA_OAUTH_ACCESS_TOKEN: "synthetic-integration-token", FIGMA_REVIEW_FILE_KEY: "Synthetic", ...extraEnv },
    stderr: "pipe",
  });
  try { await client.connect(transport); await run(client); }
  finally { await client.close(); }
}

async function inventory(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, JSON.stringify(result));
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content.find(item => item.type === "text")!.text!);
}

test("depth-limited reads cannot poison complete evidence for any focused inventory", async () => {
  for (const lens of ["copy", "flow", "simplify", "state"]) {
    await withMcp(async client => {
      const name = `figma_read_${lens}_inventory`;
      const args = { url: `https://www.figma.com/design/File${lens}`, scopeNodeIds: ["1:1"] };
      const shallow = await inventory(client, name, { ...args, depth: 1 });
      assert.equal(shallow.summary.complete, false, lens);
      assert.equal(shallow.summary.depthLimited, true, lens);
      const complete = await inventory(client, name, args);
      assert.deepEqual(complete.cache.fetched, ["1:1"], lens);
      assert.equal(complete.summary.complete, true, lens);
      assert.equal(complete.summary.textOccurrences, 1, lens);
      const reused = await inventory(client, name, args);
      assert.deepEqual(reused.cache.hits, ["1:1"], lens);
    }, { FIGMA_REVIEW_FILE_KEY: `File${lens}` });
  }
});

test("the MCP reader refuses other files, branches and an absent backend pin", async () => {
  await withMcp(async client => {
    for (const [name, args] of [
      ["figma_list_frames", { url: "https://www.figma.com/design/OtherFile/Review" }],
      ["figma_list_versions", { url: "https://www.figma.com/design/Synthetic/Review/branch/OtherBranch/Review" }],
      ["figma_screenshot", { url: "https://www.figma.com/design/OtherFile/Review", nodeIds: ["1:1"] }],
      // Published variables are library metadata and stay free, but the node
      // read they accompany is content and must still fail for another file.
      ["figma_read_page", { url: "https://www.figma.com/design/OtherFile/Review", nodeIds: ["1:1"] }],
      ["figma_read_page", { url: "https://www.figma.com/design/OtherFile/Review" }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true, name);
      assert.match(JSON.stringify(result), /restricted to the file selected/);
    }
  });
  await withMcp(async client => {
    const result = await client.callTool({ name: "figma_list_frames", arguments: { url: "https://www.figma.com/design/Synthetic/Review" } });
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result), /FIGMA_REVIEW_FILE_KEY/);
  }, { FIGMA_REVIEW_FILE_KEY: "" });
});

test("the live smoke workflow reads and stages using the current MCP contract", async () => {
  const { runLiveSmoke } = await import(pathToFileURL(join(root, "scripts/live-smoke.mjs")).href);
  await withMcp(client => runLiveSmoke(client, "Synthetic", { stage: true }));
});

test("the screenshot tool accepts 40 images and rejects a larger request", async () => {
  await withMcp(async client => {
    const args = { url: "https://www.figma.com/design/Synthetic", nodeIds: Array.from({ length: 40 }, (_, i) => `10:${i}`), maxImages: 40 };
    const result = await client.callTool({ name: "figma_screenshot", arguments: args });
    assert.ok(!result.isError, JSON.stringify(result));
    const content = result.content as Array<{ type: string }>;
    assert.equal(content.filter(item => item.type === "image").length, 40);
    const overLimit = await client.callTool({ name: "figma_screenshot", arguments: { ...args, maxImages: 41 } });
    assert.equal(overLimit.isError, true);
  });
});
