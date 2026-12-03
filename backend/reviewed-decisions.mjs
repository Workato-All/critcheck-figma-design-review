const CATEGORIES = new Set(["flow", "copy", "simplify", "state", "custom", "general"]);
const ISSUE_KEY = /^[a-z][a-z0-9._-]{2,79}$/;
const NODE_ID = /^[A-Za-z0-9:;_-]{1,128}$/;
const FILE_KEY = /^[A-Za-z0-9_-]{3,128}$/;
const MAX_DECISIONS = 500;

export function fileKeyFromFigmaUrl(figmaUrl) {
  let url;
  try { url = new URL(figmaUrl); } catch { throw new Error("figmaUrl is not a valid URL"); }
  if (url.protocol !== "https:" || !["figma.com", "www.figma.com"].includes(url.hostname) ||
      url.username || url.password || url.port) {
    throw new Error("figmaUrl must be an HTTPS link on figma.com or www.figma.com");
  }
  const match = url.pathname.match(/^\/(?:design|file|proto|board)\/([^/]+)/);
  if (!match || !FILE_KEY.test(match[1])) throw new Error("figmaUrl has no valid file key");
  const branch = url.pathname.match(/\/branch\/([^/]+)/);
  if (url.pathname.includes("/branch/") && (!branch || !FILE_KEY.test(branch[1]))) {
    throw new Error("figmaUrl has no valid branch key");
  }
  return branch ? branch[1] : match[1];
}

/** Mirrors the plugin: a legacy key names one exact finding, and its check is
 *  often unknown, so the category is left out of its identity. */
export function decisionIdentity({ file_key, node_id, category, issue_key }) {
  const legacy = String(issue_key || "").startsWith("legacy-");
  return [file_key, node_id, legacy ? "" : category, issue_key].join("\u0000");
}

/** Only exact file/layer/check/issue decisions may suppress an annotation. */
export function validateReviewedDecisions(input, figmaUrl) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_DECISIONS) {
    throw new Error(`reviewedDecisions must be an array of ${MAX_DECISIONS} items or fewer`);
  }
  const fileKey = fileKeyFromFigmaUrl(figmaUrl);
  const byIdentity = new Map();
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("reviewedDecisions contains an invalid decision");
    }
    const file_key = String(item.file_key || "");
    const node_id = String(item.node_id || "");
    const category = String(item.category || "");
    const issue_key = String(item.issue_key || "");
    if (file_key !== fileKey || !NODE_ID.test(node_id) ||
        !CATEGORIES.has(category) || !ISSUE_KEY.test(issue_key)) {
      throw new Error("reviewedDecisions contains a decision outside this file or with an invalid identity");
    }
    const reason = String(item.reason || "").trim();
    const message = String(item.message || "").trim();
    const finding_id = String(item.finding_id || "");
    if (reason.length > 500 || message.length > 600) {
      throw new Error("reviewedDecisions reason or finding text is too long");
    }
    if (finding_id.length > 128) throw new Error("reviewedDecisions finding id is too long");
    const decision = { file_key, node_id, category, issue_key, finding_id, reason, message };
    byIdentity.set(decisionIdentity(decision), decision);
  }
  return [...byIdentity.values()];
}

/** A resolved finding stays resolved: the same issue on the same layer and
 *  check is held back until the designer restores it in the plugin. */
export function validateResolvedFindings(input, figmaUrl) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_DECISIONS) {
    throw new Error(`resolvedFindings must be an array of ${MAX_DECISIONS} items or fewer`);
  }
  const fileKey = fileKeyFromFigmaUrl(figmaUrl);
  const byFinding = new Map();
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("resolvedFindings contains an invalid record");
    }
    const file_key = String(item.file_key || "");
    const node_id = String(item.node_id || "");
    const finding_id = String(item.finding_id || "");
    const check = item.check ? String(item.check) : null;
    const issue_key = item.issue_key ? String(item.issue_key) : null;
    if (file_key !== fileKey || !NODE_ID.test(node_id) || !finding_id || finding_id.length > 128 ||
        (check && !CATEGORIES.has(check)) || (issue_key && !ISSUE_KEY.test(issue_key))) {
      throw new Error("resolvedFindings contains a record outside this file or with an invalid identity");
    }
    const message = String(item.message || "").trim();
    const note = String(item.note || "").trim();
    if (message.length > 600 || note.length > 500) {
      throw new Error("resolvedFindings note or finding text is too long");
    }
    byFinding.set(node_id + "\u0000" + finding_id, {
      file_key, node_id, finding_id, check, issue_key, message, note,
    });
  }
  return [...byFinding.values()];
}

/** Same identity rule as a rejection. Older records without a check or issue
 *  key can only match the exact finding they were resolved as. */
export function filterResolvedFindings(findings, resolved, fileKey) {
  const ids = new Set(resolved.filter((item) => item.file_key === fileKey).map((item) => item.finding_id));
  const blocked = new Set(resolved.filter((item) =>
    item.issue_key && (item.check || item.issue_key.startsWith("legacy-")),
  ).map((item) =>
    decisionIdentity({ file_key: item.file_key, node_id: item.node_id, category: item.check, issue_key: item.issue_key }),
  ));
  return findings.filter((item) => {
    if (ids.has(item.finding_id)) return false;
    return !item.issue_key || !blocked.has(decisionIdentity({
      file_key: fileKey,
      node_id: item.node_id,
      category: item.category,
      issue_key: item.issue_key,
    }));
  });
}

export function filterReviewedFindings(findings, decisions, fileKey) {
  const blocked = new Set(decisions.map(decisionIdentity));
  const legacyIds = new Set(decisions.filter((decision) =>
    decision.file_key === fileKey && decision.issue_key.startsWith("legacy-") && decision.finding_id,
  ).map((decision) => decision.finding_id));
  return findings.filter((item) => {
    if (legacyIds.has(item.finding_id)) return false;
    return !item.issue_key || !blocked.has(decisionIdentity({
      file_key: fileKey,
      node_id: item.node_id,
      category: item.category,
      issue_key: item.issue_key,
    }));
  });
}
