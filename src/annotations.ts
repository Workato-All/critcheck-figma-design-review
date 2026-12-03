import { createHash } from "node:crypto";
import { isSafeSegment } from "./figma.js";
import { normalizeFigmaNodeId } from "./url.js";
import type { FigmaNode } from "./types.js";

export const REVIEW_CATEGORIES = ["flow", "copy", "simplify", "state", "custom", "general"] as const;
export type ReviewCategory = (typeof REVIEW_CATEGORIES)[number];

export const ANNOTATABLE_NODE_TYPES = new Set([
  "COMPONENT",
  "COMPONENT_SET",
  "ELLIPSE",
  "FRAME",
  "INSTANCE",
  "LINE",
  "POLYGON",
  "RECTANGLE",
  "STAR",
  "TEXT",
  "VECTOR",
]);

export const MAX_ANNOTATION_MESSAGE_CHARS = 600;
const FINDING_ID_RE = /^[a-z][a-z0-9._:-]{2,127}$/i;
const DESIGN_CHECK_MESSAGE_PREFIX_RE = /^\[Design check[^\]]*\]\s*/i;
const SEVERITY_MESSAGE_PREFIX_RE = /^(?:\[(?:blocker|high[-\s]+priority|medium[-\s]+priority|nitpick)\]\s*:?\s*|nitpick\s*:\s*)/i;

export interface StageAnnotationsClient {
  getNodes(fileKey: string, ids: string[], depth?: number): Promise<any>;
}

export interface StagedAnnotationInput {
  finding_id: string;
  node_id: string;
  /** Stable semantic issue identity, independent of finding prose and severity. */
  issue_key?: string;
  message: string;
  severity: "blocker" | "high" | "medium" | "nitpick";
  category: ReviewCategory;
}

export interface PendingAnnotation extends StagedAnnotationInput {
  issue_key: string;
  requested_node_id?: string;
}

const ISSUE_KEY_RE = /^[a-z][a-z0-9._-]{2,79}$/;

function normalizedMessage(message: string) {
  let normalized = message.replace(/\s+/g, " ").trim();
  // Priority and product identity are structured elsewhere. Strip legacy
  // prefixes defensively so an older prompt cannot make the card repeat the
  // group heading, and so prefixed/unprefixed reruns share a stable id.
  normalized = normalized.replace(DESIGN_CHECK_MESSAGE_PREFIX_RE, "");
  normalized = normalized.replace(SEVERITY_MESSAGE_PREFIX_RE, "");
  return normalized.trim();
}

/** A deterministic id survives job retries and lets the Plugin API replace the
 * previous CritCheck annotation instead of adding another one. */
export function stableFindingId({ node_id, message, category }: StagedAnnotationInput) {
  // Severity can change as a product decision is clarified; it must not make a
  // second annotation for the same anchored finding.
  const identity = [normalizeFigmaNodeId(node_id), category, normalizedMessage(message).toLocaleLowerCase("en-US")].join("\u0000");
  return `dc-${createHash("sha256").update(identity).digest("hex").slice(0, 20)}`;
}

export function annotationCategoryFromChecks(checks: unknown): ReviewCategory {
  const active = new Set(Array.isArray(checks) ? checks.map((check) => String(check)) : []);
  if (active.has("copy_check")) return "copy";
  if (active.has("flow_hierarchy_check")) return "flow";
  if (active.has("simplify")) return "simplify";
  if (active.has("state_check")) return "state";
  if (active.has("custom_check")) return "custom";
  return "general";
}

export function validateAnnotationDraft(input: StagedAnnotationInput): PendingAnnotation {
  const findingId = String(input?.finding_id || "").trim();
  const nodeId = normalizeFigmaNodeId(String(input?.node_id || "").trim());
  const message = normalizedMessage(String(input?.message || ""));
  if (!FINDING_ID_RE.test(findingId)) {
    throw new Error("finding_id must be a stable, non-empty CritCheck identifier (3–128 URL-safe characters)");
  }
  if (!nodeId || !isSafeSegment(nodeId)) throw new Error("node_id is not a valid Figma node id");
  if (!message || message.length > MAX_ANNOTATION_MESSAGE_CHARS) {
    throw new Error(`message must be between 1 and ${MAX_ANNOTATION_MESSAGE_CHARS} characters`);
  }
  if (!REVIEW_CATEGORIES.includes(input?.category)) {
    throw new Error(`category must be one of: ${REVIEW_CATEGORIES.join(", ")}`);
  }
  if (!["blocker", "high", "medium", "nitpick"].includes(input?.severity)) {
    throw new Error("severity must be blocker, high, medium, or nitpick");
  }
  // Direct staging clients predating issue_key still work, but their legacy
  // identity is tied to prose. New MCP calls require a semantic key.
  const issueKey = input.issue_key === undefined
    ? `legacy-${createHash("sha256").update(message.toLocaleLowerCase("en-US")).digest("hex").slice(0, 20)}`
    : String(input.issue_key);
  if (!ISSUE_KEY_RE.test(issueKey)) {
    throw new Error("issue_key must be a lowercase stable issue slug (3–80 characters)");
  }
  return {
    finding_id: stableFindingId({ ...input, node_id: nodeId, message }),
    node_id: nodeId,
    issue_key: issueKey,
    message,
    severity: input.severity,
    category: input.category,
  };
}

/** Validate a complete output batch against current Figma nodes without writing
 * anything. A stale/non-annotatable item rejects the batch so the reviewer has
 * to re-read and correct it before a job can expose pending annotations. */
export async function stageAnnotations(
  client: StageAnnotationsClient,
  fileKey: string,
  inputs: StagedAnnotationInput[],
): Promise<PendingAnnotation[]> {
  if (!isSafeSegment(fileKey)) throw new Error("file key is invalid");
  const drafts = inputs.map(validateAnnotationDraft);
  if (new Set(drafts.map((item) => item.finding_id)).size !== drafts.length) {
    throw new Error("annotation findings must have distinct stable finding IDs");
  }
  const ids = [...new Set(drafts.map((item) => item.node_id))];
  const response = await client.getNodes(fileKey, ids, 1);
  const resolved = new Map<string, FigmaNode>();
  for (const id of ids) {
    const node = response?.nodes?.[id]?.document as FigmaNode | undefined;
    if (!node) throw new Error(`node_id ${id} no longer exists in this file; re-read before staging annotations`);
    resolved.set(id, node);
  }
  return drafts.map((draft) => {
    const node = resolved.get(draft.node_id)!;
    if (!ANNOTATABLE_NODE_TYPES.has(node.type)) {
      throw new Error(`node_id ${draft.node_id} is a ${node.type}, which cannot hold an annotation; choose an annotatable containing node`);
    }
    return draft;
  });
}
