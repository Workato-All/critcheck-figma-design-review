import { query } from "@anthropic-ai/claude-agent-sdk";
import dotenv from "dotenv";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { permissionDeniedError } from "./agent-config.mjs";
import { reviewQueryOptions, smokeQueryLimits } from "./review-policy.mjs";
import { buildQuestionPrompt, validateQuestionRequest } from "./questions.mjs";
import { fileKeyFromFigmaUrl } from "./reviewed-decisions.mjs";

dotenv.config();

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const mcpServer = join(repoRoot, "dist", "index.js");
const { ANTHROPIC_API_KEY, FIGMA_OAUTH_ACCESS_TOKEN, FIGMA_ASK_SMOKE_URL } = process.env;

if (!ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not configured");
if (!FIGMA_OAUTH_ACCESS_TOKEN) throw new Error("FIGMA_OAUTH_ACCESS_TOKEN is not configured");
if (!FIGMA_ASK_SMOKE_URL) throw new Error("FIGMA_ASK_SMOKE_URL is required");

const limits = smokeQueryLimits(process.env.ASK_SMOKE_BUDGET_USD);

const request = validateQuestionRequest({
  figmaUrl: FIGMA_ASK_SMOKE_URL,
  question: "What named top-level frames or sections are in this scope? Keep the answer brief.",
  area: "the current page",
});
const abortController = new AbortController();
const timer = setTimeout(() => abortController.abort("Ask smoke timed out"), 120_000);
let evidenceToolCalled = false;
let answer = "";

try {
  for await (const message of query({
    prompt: buildQuestionPrompt(request),
    options: {
      ...reviewQueryOptions({
        cwd: repoRoot,
        settingSources: ["project"],
        skills: "all",
        model: "haiku",
        maxTurns: limits.maxTurns,
        // A smoke run is one small question; cap the spend so a misbehaving
        // session can't bill like a real review.
        maxBudgetUsd: limits.maxBudgetUsd,
        abortController,
        permissions: { readOnly: true, fileAccess: { repoRoot } },
        mcpServers: {
          "figma-critique": {
            command: "node",
            args: [mcpServer],
            alwaysLoad: true,
            env: { FIGMA_OAUTH_ACCESS_TOKEN, FIGMA_REVIEW_FILE_KEY: fileKeyFromFigmaUrl(request.figmaUrl) },
          },
        },
      }),
      // The same validated caps, repeated last so they are literal at the SDK
      // call and nothing composed above can replace them.
      maxBudgetUsd: limits.maxBudgetUsd,
      maxTurns: limits.maxTurns,
    },
  })) {
    if (message.type === "system" && message.subtype === "permission_denied") {
      throw permissionDeniedError(message);
    }
    if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (
          block.type === "tool_use" &&
          /figma_(list_frames|read_page|read_prototype|screenshot)$/.test(block.name)
        ) {
          evidenceToolCalled = true;
        }
      }
    }
    if (message.type === "result") {
      if (message.subtype !== "success") throw new Error(message.subtype || "Ask smoke failed");
      answer = String(message.result || "").trim();
    }
  }
} finally {
  clearTimeout(timer);
}

if (!evidenceToolCalled) throw new Error("Ask did not call a Figma evidence tool");
if (!answer) throw new Error("Ask returned no answer");
console.log("Ask smoke passed: the headless session read the Figma file and returned an answer");
