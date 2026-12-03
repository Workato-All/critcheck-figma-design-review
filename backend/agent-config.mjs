import { authorizeFileTool, secretReadRules } from "./file-access.mjs";

const FIGMA_MCP_PREFIX = "mcp__figma-critique__";
const FILE_TOOLS = new Set(["Read", "Glob", "Grep"]);
// No shell. The SDK auto-approves "read-only" shell commands inside the working
// directory (grep -r, tail, cat) without asking canUseTool, so a hostile design
// could have one print .env even though Read refuses it. Reviews never need a
// shell: they use Read, Skill and the Figma tools.
const ALWAYS_DISALLOWED = ["Bash"];
const HEADLESS_SUPPORT_TOOLS = new Set([
  "Read",
  "Glob",
  "Grep",
  "Skill",
  "Task",
  "Agent",
]);
const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);
const STAGE_ANNOTATIONS_TOOL = "mcp__figma-critique__figma_stage_annotations";
// Review this list when adding an MCP capability. A matching server prefix
// alone must not authorize a future write/admin tool.
export const FIGMA_READ_TOOLS = Object.freeze([
  "figma_status", "figma_list_frames", "figma_read_copy_inventory",
  "figma_read_flow_inventory", "figma_read_simplify_inventory", "figma_read_state_inventory",
  "figma_read_prototype", "figma_list_versions", "figma_diff", "figma_read_page", "figma_screenshot",
]);

export function isFigmaToolAllowed(name, { readOnly = false } = {}) {
  return FIGMA_READ_TOOLS.includes(name) || (!readOnly && name === "figma_stage_annotations");
}

/**
 * Company-managed Claude policy can disable bypassPermissions entirely.
 * There is no human sitting in the headless SDK session, so permissions must
 * be handled programmatically. Do not put bare tool names in allowedTools:
 * the Agent SDK auto-approves them before it invokes canUseTool.
 */
export async function authorizeHeadlessTool(
  toolName,
  input,
  { readOnly = false, disallowSubagents = false, activeChecks = [], prdText = "", fileAccess } = {},
) {
  if (typeof toolName === "string" && toolName.startsWith(FIGMA_MCP_PREFIX)) {
    if (readOnly && toolName === STAGE_ANNOTATIONS_TOOL) {
      return {
        behavior: "deny",
        message: "Ask about this file is chat-only and cannot stage annotations.",
      };
    }
    if (!isFigmaToolAllowed(toolName.slice(FIGMA_MCP_PREFIX.length), { readOnly })) {
      return { behavior: "deny", message: "This Figma tool is not authorized for the review runtime." };
    }
    if (toolName === STAGE_ANNOTATIONS_TOOL && activeChecks.length) {
      const allowed = new Set(activeChecks);
      const invalid = !Array.isArray(input?.annotations) || input.annotations.some((annotation) => {
        const checks = Array.isArray(annotation?.source_checks)
          ? [...new Set(annotation.source_checks.map((value) => String(value ?? "").trim()).filter(Boolean))]
          : [];
        return checks.length === 0 || checks.some((check) => !allowed.has(check));
      });
      if (invalid) {
        return {
          behavior: "deny",
          message: `Every staged annotation must include source_checks using only active checks: ${activeChecks.join(", ")}.`,
        };
      }
    }
    return { behavior: "allow", updatedInput: input };
  }
  // Read, Glob and Grep see only the review skills and this run's saved tool
  // results; see file-access.mjs. Checked before the general support tools.
  if (FILE_TOOLS.has(toolName)) return authorizeFileTool(toolName, input, fileAccess);
  if (HEADLESS_SUPPORT_TOOLS.has(toolName)) {
    if (disallowSubagents && SUBAGENT_TOOLS.has(toolName)) {
      return { behavior: "deny", message: "Subagents are disabled for this review." };
    }
    // Background sub-agents die with the SDK turn: the main agent announces
    // "they're running, I'll wait", that text-only turn ends the query, and the
    // batch findings never come back — the job lands as "done" with no review.
    // Background is the harness default, so force foreground here rather than
    // trusting the skill's Step 3 prose to be followed.
    if (SUBAGENT_TOOLS.has(toolName) && input?.run_in_background !== false) {
      return { behavior: "allow", updatedInput: { ...input, run_in_background: false } };
    }
    return { behavior: "allow", updatedInput: input };
  }
  return {
    behavior: "deny",
    message: `The headless review backend does not auto-authorize ${toolName}.`,
  };
}

export function headlessPermissionOptions({
  readOnly = false,
  disallowSubagents = false,
  activeChecks = [],
  prdText = "",
  fileAccess,
} = {}) {
  const denied = [
    ...ALWAYS_DISALLOWED,
    ...(readOnly ? [STAGE_ANNOTATIONS_TOOL] : []),
    ...(disallowSubagents ? SUBAGENT_TOOLS : []),
    ...(fileAccess ? secretReadRules(fileAccess) : []),
  ];
  return {
    // Limit availability as well as execution. Keep every supported skill,
    // reference and foreground-agent capability; MCP tools are separate.
    tools: [...HEADLESS_SUPPORT_TOOLS].filter((tool) => !disallowSubagents || !SUBAGENT_TOOLS.has(tool)),
    permissionMode: "default",
    // The permission callback is the sole grant: static bare entries bypass
    // it in the Agent SDK and would let all tools from an MCP server through.
    allowedTools: [],
    canUseTool: (toolName, input) => authorizeHeadlessTool(
      toolName,
      input,
      { readOnly, disallowSubagents, activeChecks, prdText, fileAccess },
    ),
    // Focused Copy already receives a loss-aware section inventory. Removing
    // fan-out from the model's context prevents the generic kernel path from
    // multiplying one compact sweep into five 100k-token frame reviewers.
    disallowedTools: denied,
  };
}

export const HEADLESS_PERMISSION_OPTIONS = Object.freeze(headlessPermissionOptions());

export function permissionDeniedError(message) {
  const reason = message.decision_reason || message.message || "permission policy denied it";
  return new Error(
    `Tool permission denied for ${message.tool_name || "an unknown tool"}: ${reason}`,
  );
}
