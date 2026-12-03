#!/usr/bin/env node
/**
 * Opt-in live OAuth smoke for the built MCP server.
 *
 * This script never mutates Figma. It requires an explicit file key and a
 * short-lived FIGMA_OAUTH_ACCESS_TOKEN. `--stage` additionally verifies the
 * non-mutating annotation-staging contract against one current frame.
 *
 *   FIGMA_OAUTH_ACCESS_TOKEN=... node scripts/live-smoke.mjs --file-key KEY
 *   FIGMA_OAUTH_ACCESS_TOKEN=... node scripts/live-smoke.mjs --file-key KEY --stage
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export async function runLiveSmoke(client, fileKey, { stage = false } = {}) {
  const fileUrl = `https://www.figma.com/design/${fileKey}/oauth-smoke`;
  async function call(name, args) {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 300_000 });
    const text = (result.content ?? []).find((item) => item.type === "text")?.text ?? "";
    if (result.isError) throw new Error(`${name} failed: ${text}`);
    try {
      return { result, json: JSON.parse(text) };
    } catch {
      throw new Error(`${name} returned non-JSON output`);
    }
  }

  const status = await call("figma_status", {});
  if (status.json?.ok !== true || status.json?.auth !== "oauth") {
    throw new Error("Figma OAuth status check failed");
  }
  const frames = await call("figma_list_frames", { url: fileUrl });
  const firstFrame = frames.json?.frames?.[0];
  if (!firstFrame) throw new Error("No reviewable frame was found");
  await call("figma_read_page", {
    url: `${fileUrl}?node-id=${String(firstFrame.id).replace(":", "-")}`,
    scope: "frame",
  });
  console.log("OAuth read smoke passed");

  if (stage) {
    const staged = await call("figma_stage_annotations", {
      fileKey,
      annotations: [{
        finding_id: "dc-live-smoke",
        issue_key: "live-smoke-staging",
        node_id: firstFrame.id,
        message: "Live smoke staging check — no Figma changes are made.",
        severity: "nitpick",
        category: "general",
      }],
    });
    if (!Array.isArray(staged.json?.pendingAnnotations) || staged.json.pendingAnnotations.length !== 1) {
      throw new Error("Annotation staging did not return one pending annotation");
    }
    console.log("Non-mutating annotation staging smoke passed");
  }
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const argv = process.argv.slice(2);
  const keyIndex = argv.indexOf("--file-key");
  const fileKey = keyIndex >= 0 ? argv[keyIndex + 1] : process.env.SMOKE_FILE_KEY;
  const token = process.env.FIGMA_OAUTH_ACCESS_TOKEN;
  if (!token) throw new Error("FIGMA_OAUTH_ACCESS_TOKEN is required (use a backend-refreshed short-lived token)");
  if (!fileKey) throw new Error("Use --file-key KEY or set SMOKE_FILE_KEY; no file is selected by default");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(here, "..", "dist", "index.js")],
    env: { FIGMA_OAUTH_ACCESS_TOKEN: token, FIGMA_REVIEW_FILE_KEY: fileKey },
    stderr: "pipe",
  });
  const client = new Client({ name: "figma-critique-live-smoke", version: "1.0.0" });
  try {
    await client.connect(transport);
    await runLiveSmoke(client, fileKey, { stage: argv.includes("--stage") });
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
