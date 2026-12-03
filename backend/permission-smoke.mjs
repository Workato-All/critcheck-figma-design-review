import { query } from "@anthropic-ai/claude-agent-sdk";
import dotenv from "dotenv";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { headlessPermissionOptions, permissionDeniedError } from "./agent-config.mjs";

dotenv.config();

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const mcpServer = join(repoRoot, "dist", "index.js");
const { ANTHROPIC_API_KEY, FIGMA_OAUTH_ACCESS_TOKEN } = process.env;

if (!ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not configured");
if (!FIGMA_OAUTH_ACCESS_TOKEN) throw new Error("FIGMA_OAUTH_ACCESS_TOKEN is not configured");

const abortController = new AbortController();
const timer = setTimeout(() => abortController.abort("permission smoke timed out"), 90_000);
let calledStatus = false;
let statusSucceeded = false;
let completed = false;
const statusToolUseIds = new Set();

try {
  for await (const message of query({
    prompt: "Call figma_status exactly once, then reply with only: permission smoke passed",
    options: {
      cwd: repoRoot,
      model: "haiku",
      // One turn may be spent discovering deferred MCP tools before the call.
      maxTurns: 5,
      // One tool call and a one-line reply; cap the spend to match.
      maxBudgetUsd: Number(process.env.PERMISSION_SMOKE_BUDGET_USD ?? 0.5),
      abortController,
      ...headlessPermissionOptions({ fileAccess: { repoRoot } }),
      mcpServers: {
        "figma-critique": {
          command: "node",
          args: [mcpServer],
          env: { FIGMA_OAUTH_ACCESS_TOKEN },
        },
      },
    },
  })) {
    if (message.type === "system" && message.subtype === "permission_denied") {
      throw permissionDeniedError(message);
    }
    if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type === "tool_use" && block.name.endsWith("figma_status")) {
          calledStatus = true;
          statusToolUseIds.add(block.id);
        }
      }
    }
    if (message.type === "user" && Array.isArray(message.message?.content)) {
      for (const block of message.message.content) {
        if (block.type !== "tool_result" || !statusToolUseIds.has(block.tool_use_id)) continue;
        const resultText = JSON.stringify(block.content);
        if (/haven't granted|permission denied|ungranted/i.test(resultText)) {
          throw new Error("figma_status was still blocked by tool permissions");
        }
        if (/\\?"ok\\?"\s*:\s*true/.test(resultText)) statusSucceeded = true;
      }
    }
    if (message.type === "result") {
      if (message.subtype !== "success" && !statusSucceeded) {
        throw new Error(message.subtype || "smoke failed");
      }
      if (/haven't granted|permission denied|ungranted/i.test(message.result || "")) {
        throw new Error("figma_status was still blocked by tool permissions");
      }
      completed = true;
    }
    if (statusSucceeded) {
      completed = true;
      break;
    }
  }
} finally {
  clearTimeout(timer);
}

if (!calledStatus) throw new Error("The agent did not call figma_status");
if (!statusSucceeded) throw new Error("figma_status did not return an authenticated result");
if (!completed) throw new Error("The permission smoke did not complete");
console.log("permission smoke passed: figma_status executed in a headless SDK session");
