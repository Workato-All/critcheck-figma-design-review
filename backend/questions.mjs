import { fileKeyFromFigmaUrl } from "./reviewed-decisions.mjs";

export function validateQuestionRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("request body must be a JSON object");
  }
  const figmaUrl = String(input.figmaUrl || "").trim();
  const question = String(input.question || "").trim();
  const area = String(input.area || "").trim();
  if (!figmaUrl) throw new Error("figmaUrl is required");
  try { fileKeyFromFigmaUrl(figmaUrl); } catch {
    throw new Error("figmaUrl doesn't look like a Figma design/file/proto/board link");
  }
  if (!question) throw new Error("question is required");
  if (question.length > 8_000) throw new Error("question must be 8000 characters or fewer");
  const rawScopeNodeIds = input.scopeNodeIds;
  if (rawScopeNodeIds !== undefined && !Array.isArray(rawScopeNodeIds)) {
    throw new Error("scopeNodeIds must be an array");
  }
  const scopeNodeIds = (rawScopeNodeIds ?? []).map((id) => String(id || "").trim());
  if (scopeNodeIds.some((id) => !id)) throw new Error("scopeNodeIds must not contain empty ids");
  if (scopeNodeIds.length > 50) throw new Error("scopeNodeIds must contain 50 ids or fewer");
  if (new Set(scopeNodeIds).size !== scopeNodeIds.length) {
    throw new Error("scopeNodeIds must not contain duplicates");
  }
  return {
    figmaUrl,
    question,
    area,
    scopeNodeIds,
    kind: "ask",
    mode: "ask_about_this_file",
  };
}

export function buildQuestionPrompt({ figmaUrl, question, area, scopeNodeIds = [] }) {
  return [
    "Use the project skill `ask-about-this-file`.",
    `Answer this question about the Figma file: ${question}`,
    `Figma URL: ${figmaUrl}.`,
    area ? `Scope: ${area}.` : "Scope: the current page.",
    scopeNodeIds.length
      ? `Authoritative selected scope node IDs: ${scopeNodeIds.join(", ")}. Use these IDs when scoping file evidence; do not infer selection from names.`
      : "No selected node IDs were supplied. Use the narrowest evidence scope that answers the question.",
    "This runs headless from the Figma plugin. Do not ask a question before proceeding; " +
      "make the narrowest reasonable assumption and state it. Answer in chat only and do not stage or modify annotations.",
  ].join(" ");
}
