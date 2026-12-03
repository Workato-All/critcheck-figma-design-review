export interface ParsedFigmaUrl {
  fileKey: string;
  /** Node id in API form (colon-separated), e.g. "1:23". */
  nodeId?: string;
}

/** Normalize a node id copied from a Figma URL (`12-34`) to the API's map-key
 * form (`12:34`). Tool callers frequently pass URL-form ids in bulk arrays;
 * Figma accepts them in the request but returns colon-form response keys. */
export function normalizeFigmaNodeId(nodeId: string): string {
  return nodeId.replace(/-/g, ":");
}

/**
 * Parse a Figma URL into a file key and optional node id.
 * Handles /design/, /file/, /proto/, and /board/ URLs (designers routinely
 * share prototype links — same file key) and converts the "node-id" query
 * param from dash form (1-23) to API form (1:23). A branch URL
 * (…/design/<key>/branch/<branchKey>/…) resolves to the BRANCH key — the
 * branch is its own file, and matching the main key would silently read the
 * wrong content.
 */
export function parseFigmaUrl(url: string): ParsedFigmaUrl {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error(`Not a valid URL: ${url}`);
  }
  if (u.protocol !== "https:" || !["figma.com", "www.figma.com"].includes(u.hostname) ||
      u.username || u.password || u.port) {
    throw new Error("Use an HTTPS URL on figma.com or www.figma.com");
  }
  const match = u.pathname.match(/^\/(?:design|file|proto|board)\/([A-Za-z0-9_-]+)(?:\/|$)/);
  if (!match) {
    throw new Error(`Could not find a Figma file key in URL: ${url}`);
  }
  const branch = u.pathname.match(/\/branch\/([A-Za-z0-9_-]+)(?:\/|$)/);
  if (u.pathname.includes("/branch/") && !branch) throw new Error("Figma branch URL has no valid branch key");
  const fileKey = branch ? branch[1] : match[1];
  const raw = u.searchParams.get("node-id") ?? undefined;
  const nodeId = raw ? normalizeFigmaNodeId(raw) : undefined;
  return { fileKey, nodeId };
}
