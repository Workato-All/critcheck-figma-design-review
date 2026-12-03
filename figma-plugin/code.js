// CritCheck — plugin main thread.
//
// The Figma plugin sandbox has no network access on this side, and the Plugin
// API cannot make backend REST calls — so this side owns canvas-adjacent state
// (current file/page/selection), clientStorage, notifications, and the local
// annotation write in Design Mode. The backend only reads the file and
// stages validated annotations; it never changes the Figma file during a review.

const SETTINGS_KEY = "design-check.settings";
const LAST_JOB_KEY = "design-check.lastJob";
const REVIEW_HISTORY_KEY = "design-check.reviewHistory";
const FILE_URLS_KEY = "design-check.fileUrls";
// Per-finding ratings, and the check/job each finding came from. Both are
// keyed by the stable CritCheck finding id, so they survive re-running a
// review over the same frames — the annotation is replaced, not duplicated.
const ANNOTATION_FEEDBACK_KEY = "design-check.annotationFeedback";
const FINDING_INDEX_KEY = "design-check.findingIndex";
const REVIEWED_DECISIONS_KEY = "design-check.reviewedDecisions";
// Resolving is the only signal the Figma file cannot carry: an Annotation has
// no resolved state (its fields are label, labelMarkdown, properties,
// categoryId — nothing else), so a finding the designer acted on and one they
// swept away in a batch delete look identical on the canvas.
const RESOLVED_KEY = "design-check.resolvedFindings";
// Verdicts live IN the file, on the layer they are about. Shared plugin data
// is keyed by a namespace rather than by the plugin's id, so it works in a
// build whose manifest has no id; every teammate who opens the file sees the
// same verdicts; and the backend can harvest them over the REST API with
// plugin_data=shared instead of needing a store of its own. clientStorage
// stays as the fallback for an install that refuses document writes.
const PLUGIN_DATA_NAMESPACE = "designcheck";
const NODE_FEEDBACK_KEY = "feedback";
const NODE_RESOLVED_KEY = "resolved";
const NODE_REVIEWED_KEY = "reviewedDecisions";
const NODE_FINDING_INDEX_KEY = "findingIndex";
// Figma's ceiling is 100 kB for namespace + key + value combined. Leave
// headroom rather than discover it by having setSharedPluginData throw
// part-way through a resolve.
const MAX_PLUGIN_DATA_BYTES = 95000;
// Which layers on a page hold resolved records. Without it the scan has to ask
// every annotatable node whether it has plugin data, which is two reads per
// node across a whole page — thousands of main-thread calls before the UI can
// paint. Cached per device rather than in the file: it is derivable from the
// file, so caching it there would mean dirtying someone's document to store
// something we can rebuild.
const RESOLVED_INDEX_KEY = "design-check.resolvedIndex";
const RESOLVED_INDEX_PAGES = 20;
// The same index, kept in the file as well as on the device, because two
// different consumers need it. The device copy makes the local scan cheap.
// The file copy lets an external job harvest verdicts over the REST API by
// fetching only the layers that carry them — GET /v1/files/:key returns the
// whole document, which stops being affordable as adoption grows — and it
// means a teammate's first open of the file doesn't pay a full walk either.
// Maintained by WRITES, not by scans: opening a page with no records must
// never dirty someone's document.
const DOC_RECORD_INDEX_KEY = "recordIndex";
const DOC_RECORD_INDEX_PAGES = 50;
const HISTORY_LIMIT = 20;
const FINDING_INDEX_LIMIT = 500;
const RESOLVED_LIMIT = 500;
const REVIEWED_LIMIT = 500;
const ISSUE_KEY_RE = /^[a-z][a-z0-9._-]{2,79}$/;
const ANNOTATABLE_NODE_TYPES = new Set([
  "COMPONENT", "COMPONENT_SET", "ELLIPSE", "FRAME", "INSTANCE", "LINE",
  "POLYGON", "RECTANGLE", "STAR", "TEXT", "VECTOR",
]);
// Every finding lands in ONE annotation category. Mapping each check onto
// whatever built-in label a file happened to have made the category say
// nothing useful: files disagreed on what "Interaction" meant, and a file
// missing the label produced silently uncategorized annotations. Which check
// found a thing now lives in the plugin's finding index, where it can be shown
// and filtered without writing a second meaning into the file.
const DESIGN_CHECK_CATEGORY_LABEL = "CritCheck";
const DESIGN_CHECK_CATEGORY_COLOR = "orange";
const DESIGN_CHECK_ID_RE = /(?:CritCheck|Design Check) ID:\s*([a-z0-9._:-]+)/i;
const DESIGN_CHECK_MESSAGE_PREFIX_RE = /^\[Design check[^\]]*\]\s*/i;
const SEVERITY_MESSAGE_PREFIX_RE = /^(?:\[(?:blocker|high[-\s]+priority|medium[-\s]+priority|nitpick)\]\s*:?\s*|nitpick\s*:\s*)/i;
// Fitting a tiny text layer can zoom the canvas to several hundred percent,
// hiding its annotation and all surrounding context. One hundred percent is
// close enough to identify the target while still leaving room around it.
const MAX_ANNOTATION_FOCUS_ZOOM = 1;

// figma.fileKey (and, in some contexts, document plugin data) can THROW
// rather than return undefined depending on how the plugin is installed and
// what the org allows — never let that kill the state push.

// A plugin instance belongs to one file. Keep a session copy when persistence
// is unavailable, and never infer file identity from a non-unique file name.
let sessionFileUrl = null;

function fileKeyFromReviewUrl(value) {
  const path = String(value || "").split(/[?#]/)[0];
  const file = path.match(/^https:\/\/(?:www\.)?figma\.com\/(?:design|file|proto|board)\/([A-Za-z0-9_-]+)(?:\/|$)/i);
  if (!file) return null;
  const branch = path.match(/\/branch\/([A-Za-z0-9_-]+)(?:\/|$)/);
  return branch ? branch[1] : file[1];
}
async function getStoredFileUrl() {
  if (sessionFileUrl) return sessionFileUrl;
  try {
    const v = figma.root.getPluginData("design-check.fileUrl");
    if (v) return v;
  } catch (e) { /* fall through */ }
  const map = (await figma.clientStorage.getAsync(FILE_URLS_KEY)) || {};
  let key = null;
  try { key = figma.fileKey; } catch (e) { /* require a link for this session */ }
  return key ? map[key] || null : null;
}

async function setStoredFileUrl(url) {
  sessionFileUrl = url;
  try {
    figma.root.setPluginData("design-check.fileUrl", url);
    return;
  } catch (e) { /* fall through */ }
  const map = (await figma.clientStorage.getAsync(FILE_URLS_KEY)) || {};
  let key = null;
  try { key = figma.fileKey; } catch (e) { /* the session copy still works */ }
  if (!key) return;
  map[key] = url;
  await storageSet(FILE_URLS_KEY, map);
}

/** clientStorage is unavailable in a dev-imported build with no manifest `id`,
 *  so every write throws and Figma surfaces it as a plugin error the designer
 *  can't act on. Reads already fall back; writes drop quietly here — settings
 *  simply don't persist. History reports its own failure separately. */
async function storageSet(key, value) {
  try {
    await figma.clientStorage.setAsync(key, value);
  } catch (e) {
    console.warn("CritCheck: no plugin storage, not persisting " + key + " (" + (e && e.message ? e.message : "unknown error") + ")");
  }
}

figma.showUI(__html__, { width: 520, height: 760, themeColors: true });

/** Ids from a node up to the page, nearest first — the node's own id included. */
function ancestorIds(node) {
  const ids = [];
  for (let n = node; n && n.type !== "PAGE"; n = n.parent) ids.push(n.id);
  return ids;
}

/** The reviewable container a node belongs to: itself when it sits directly on
 *  the page or in a section, otherwise the nearest ancestor that does. Selecting
 *  five frames inside a section must scope to those five frames — rolling every
 *  selection up to its top-level ancestor made that indistinguishable from
 *  selecting the whole section. A layer inside a frame still resolves to its
 *  frame, since a lone text node isn't a reviewable unit. */
function scopeTarget(node) {
  let n = node;
  while (n.parent && n.parent.type !== "PAGE" && n.parent.type !== "SECTION") n = n.parent;
  return n;
}

/** What the current selection scopes a review to. */
function selectionSummary() {
  const picked = new Map();
  for (const node of figma.currentPage.selection) {
    const target = scopeTarget(node);
    if (picked.has(target.id)) continue;
    const parent = target.parent;
    picked.set(target.id, {
      id: target.id,
      name: target.name,
      type: target.type,
      section: parent && parent.type === "SECTION" ? parent.name : null,
      ancestors: ancestorIds(target).slice(1), // everything above the target
    });
  }
  // Selecting a section AND something inside it is one scope, not two.
  const ids = new Set(picked.keys());
  return Array.from(picked.values())
    .filter((item) => !item.ancestors.some((id) => ids.has(id)))
    .map(({ ancestors, ...item }) => item);
}

/** Partition a whole page into sections plus standalone design containers.
 * Sections remain intact; their frames must not appear again as separate roots. */
const FRAME_LIKE = ["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"];

/** How many frames a top-level container holds, so a section of 40 frames isn't
 *  planned like a single screen. Hidden children are skipped and the walk stops
 *  a few levels down, because the backend only needs a size to batch by. */
function frameCount(node, depth = 0) {
  if (!["SECTION", "GROUP"].includes(node.type) || !node.children || depth > 3) return 1;
  let total = 0;
  for (const child of node.children) {
    if (child.visible === false) continue;
    if (["SECTION", "GROUP"].includes(child.type)) total += frameCount(child, depth + 1);
    else if (FRAME_LIKE.includes(child.type)) total += 1;
  }
  return Math.max(1, total);
}

function pageSectionSummary() {
  return figma.currentPage.children
    .filter((node) => {
      if (node.visible === false) return false;
      if (["SECTION", "FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"].includes(node.type)) return true;
      return node.type === "GROUP" && node.findOne &&
        Boolean(node.findOne((child) => ["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"].includes(child.type)));
    })
    .map((node) => ({ id: node.id, name: node.name, type: node.type, frames: frameCount(node) }));
}

function annotationMetadata(findingId) {
  return "\n\n`CritCheck ID: " + findingId + "`";
}

/** Priority and category are already visible around the message. Keep legacy
 * model output from repeating that metadata in the finding itself. */
function cleanFindingMessage(value) {
  return String(value || "")
    .trim()
    .replace(DESIGN_CHECK_MESSAGE_PREFIX_RE, "")
    .replace(SEVERITY_MESSAGE_PREFIX_RE, "")
    .trim();
}

/** Figma shows the annotation's category in its own panel, and every finding
 *  now lands in one called "CritCheck" — so the heading was saying it a
 *  second time above every note, costing a line of the reader's attention for
 *  nothing. It stays only when the editor refused to create the category, in
 *  which case it is the only thing attributing the note to this tool. */
function labelMarkdownFor(annotation, categorized) {
  const heading = categorized ? "" : "## CritCheck\n";
  return heading + cleanFindingMessage(annotation.message) + annotationMetadata(annotation.finding_id);
}

function copiedAnnotation(annotation) {
  const copy = {};
  if (annotation.labelMarkdown) copy.labelMarkdown = annotation.labelMarkdown;
  else if (annotation.label) copy.label = annotation.label;
  if (annotation.properties) copy.properties = annotation.properties;
  if (annotation.categoryId) copy.categoryId = annotation.categoryId;
  return copy;
}

function findingIdFromAnnotation(annotation) {
  const label = String(annotation && (annotation.labelMarkdown || annotation.label) || "");
  const match = DESIGN_CHECK_ID_RE.exec(label);
  return match ? match[1] : null;
}

/** The file's "CritCheck" category, created once if this file has none.
 *  A restricted or older editor may refuse to add one; an uncategorized
 *  annotation is still visible in Design Mode, so that stays a soft failure. */
async function ensureDesignCheckCategoryId(categories) {
  const wanted = DESIGN_CHECK_CATEGORY_LABEL.toLocaleLowerCase("en-US");
  const existing = (categories || []).find(
    (item) => [wanted, "design check"].includes(String(item.label || "").toLocaleLowerCase("en-US")),
  );
  if (existing) return existing.id;
  if (!figma.annotations || typeof figma.annotations.addAnnotationCategoryAsync !== "function") return null;
  try {
    const created = await figma.annotations.addAnnotationCategoryAsync({
      label: DESIGN_CHECK_CATEGORY_LABEL,
      color: DESIGN_CHECK_CATEGORY_COLOR,
    });
    return created && created.id ? created.id : null;
  } catch (e) {
    return null;
  }
}

/** The finding text alone. The heading strip is still needed for annotations
 *  written before the category made it redundant, and for any written where
 *  the editor would not create the category. */
function annotationBodyText(annotation) {
  const body = String((annotation && (annotation.labelMarkdown || annotation.label)) || "")
    .replace(/^\s*#+\s*(?:CritCheck|Design Check)\s*/i, "")
    .replace(/\s*`(?:CritCheck|Design Check) ID:\s*[a-z0-9._:-]+`\s*$/i, "")
    .trim();
  return cleanFindingMessage(body);
}

function readDocRecordIndex() {
  try {
    const raw = figma.root.getSharedPluginData(PLUGIN_DATA_NAMESPACE, DOC_RECORD_INDEX_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.pages === "object" && !Array.isArray(parsed.pages) ? parsed.pages : null;
  } catch (e) {
    return null;
  }
}

function writeDocRecordIndex(pages) {
  const keys = Object.keys(pages);
  const trimmed = {};
  for (const key of keys.slice(-DOC_RECORD_INDEX_PAGES)) {
    if (pages[key] && pages[key].length) trimmed[key] = Array.from(new Set(pages[key]));
  }
  const payload = JSON.stringify({ v: 1, pages: trimmed });
  if (utf8Length(payload) > MAX_PLUGIN_DATA_BYTES) return false;
  try {
    figma.root.setSharedPluginData(PLUGIN_DATA_NAMESPACE, DOC_RECORD_INDEX_KEY, payload);
    return true;
  } catch (e) {
    return false; // this install won't write to the document; the device copy still works
  }
}

async function resolvedIndexFor(pageId) {
  const stored = await figma.clientStorage.getAsync(RESOLVED_INDEX_KEY).catch(() => null);
  const all = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  return Array.isArray(all[pageId]) ? all[pageId] : null; // null = never built
}

async function saveResolvedIndex(pageId, nodeIds) {
  const stored = await figma.clientStorage.getAsync(RESOLVED_INDEX_KEY).catch(() => null);
  const all = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  all[pageId] = Array.from(new Set(nodeIds));
  const pages = Object.keys(all);
  // Bounded: a long-lived file accumulates pages, and this is only a cache.
  if (pages.length > RESOLVED_INDEX_PAGES) {
    pages.slice(0, pages.length - RESOLVED_INDEX_PAGES).forEach((key) => { delete all[key]; });
  }
  await storageSet(RESOLVED_INDEX_KEY, all);
}

function readNodeFeedbackInto(target, node, overwrite) {
  const feedback = readNodeJson(node, NODE_FEEDBACK_KEY, null);
  if (!feedback || typeof feedback !== "object" || Array.isArray(feedback)) return;
  for (const key of Object.keys(feedback)) {
    if (overwrite || !(key in target)) target[key] = feedback[key];
  }
}

function readNodeResolvedInto(target, node) {
  const resolved = readNodeJson(node, NODE_RESOLVED_KEY, null);
  if (!Array.isArray(resolved) || !resolved.length) return false;
  for (const record of resolved) if (record && record.finding_id) target.push(record);
  return true;
}

function readNodeReviewedInto(target, node) {
  const decisions = readNodeJson(node, NODE_REVIEWED_KEY, null);
  if (!Array.isArray(decisions) || !decisions.length) return false;
  for (const record of decisions) {
    if (record && record.node_id === node.id && ISSUE_KEY_RE.test(record.issue_key || "")) {
      target.push({ ...record, stored_in: "file" });
    }
  }
  return true;
}

function readNodeFindingIndexInto(target, node) {
  const index = readNodeJson(node, NODE_FINDING_INDEX_KEY, null);
  if (!index || typeof index !== "object" || Array.isArray(index)) return;
  for (const annotation of Array.isArray(node.annotations) ? node.annotations : []) {
    const findingId = findingIdFromAnnotation(annotation);
    const record = findingId && index[findingId];
    if (record && ISSUE_KEY_RE.test(record.issue_key || "") &&
        ["flow", "copy", "simplify", "state", "custom", "general"].includes(record.category)) {
      target[findingId] = record;
    }
  }
}

function hasNodeReviewedDecisions(node) {
  return (readNodeJson(node, NODE_REVIEWED_KEY, []) || []).length > 0;
}

/** Everything CritCheck keeps on the page: live annotations, the verdicts
 *  recorded against them, and the records of findings already resolved.
 *
 *  Annotations come off a plain property read, cheap enough to do for every
 *  annotatable node. Plugin data does not — so verdicts are read only from
 *  the layers that still carry a finding (bounded by finding count, not page
 *  size), and resolved records only from the layers a cached index names.
 *  A resolved finding has no annotation left to find it by, which is why that
 *  index exists at all; the first scan of a page builds it with one full walk.
 *
 *  The id marker is the source of truth for ownership, not the category: a
 *  designer can recategorize an annotation by hand and it is still ours,
 *  while a human annotation sitting in the legacy Design Check category is not. */
async function scanCurrentPage() {
  const result = { annotations: [], feedback: {}, resolved: [], reviewedDecisions: [], findingIndex: {} };
  const page = figma.currentPage;
  if (!page || typeof page.findAll !== "function") return result;

  // File first: it is shared, so a teammate opening this file benefits from
  // whatever this or any other device has already recorded.
  const docPages = readDocRecordIndex();
  const index = (docPages && Array.isArray(docPages[page.id]) ? docPages[page.id] : null)
    || await resolvedIndexFor(page.id).catch(() => null);
  const fullWalk = index === null;
  const carriers = new Set();
  const annotated = [];

  for (const node of page.findAll((candidate) => ANNOTATABLE_NODE_TYPES.has(candidate.type))) {
    const annotations = Array.isArray(node.annotations) ? node.annotations : [];
    let ours = false;
    for (const annotation of annotations) {
      const findingId = findingIdFromAnnotation(annotation);
      if (!findingId) continue;
      ours = true;
      result.annotations.push({
        finding_id: findingId,
        node_id: node.id,
        node_name: node.name,
        node_type: node.type,
        message: annotationBodyText(annotation),
      });
    }
    if (ours) annotated.push(node);
    if (fullWalk) {
      if (readNodeResolvedInto(result.resolved, node)) carriers.add(node.id);
      if (readNodeReviewedInto(result.reviewedDecisions, node)) carriers.add(node.id);
    }
  }

  for (const node of annotated) {
    readNodeFeedbackInto(result.feedback, node, true);
    readNodeFindingIndexInto(result.findingIndex, node);
    if (!fullWalk) readNodeReviewedInto(result.reviewedDecisions, node);
  }

  if (!fullWalk) {
    for (const nodeId of index) {
      let node = null;
      try { node = await figma.getNodeByIdAsync(nodeId); } catch (e) { node = null; }
      // A stale entry proves nothing — the layer may have been deleted since.
      if (!node || !nodeIsOnCurrentPage(node)) continue;
      if (readNodeResolvedInto(result.resolved, node)) carriers.add(node.id);
      if (readNodeReviewedInto(result.reviewedDecisions, node)) carriers.add(node.id);
      readNodeFeedbackInto(result.feedback, node, false);
    }
  }

  if (fullWalk) {
    const found = Array.from(carriers);
    await saveResolvedIndex(page.id, found).catch(() => {});
    // Reconcile the file copy only when there is actually something to point
    // at — a page with no records must not be written to just for opening it.
    if (found.length && !readDocRecordIndex()) {
      writeDocRecordIndex({ [page.id]: found });
    }
  }
  result.resolved.sort((a, b) => (b.resolved_at || 0) - (a.resolved_at || 0));
  return result;
}

/** Every write that changes which layers carry records updates both copies:
 *  the device cache the scan reads, and the file copy the REST harvest reads. */
async function noteRecordCarrier(pageId, nodeId, stillCarries) {
  const pages = readDocRecordIndex() || {};
  const current = Array.isArray(pages[pageId]) ? pages[pageId] : [];
  const next = current.filter((id) => id !== nodeId);
  if (stillCarries) next.push(nodeId);
  pages[pageId] = next;
  writeDocRecordIndex(pages);

  const cached = await resolvedIndexFor(pageId).catch(() => null);
  if (cached === null) return; // no device cache yet; the first scan builds it
  const cachedNext = cached.filter((id) => id !== nodeId);
  if (stillCarries) cachedNext.push(nodeId);
  await saveResolvedIndex(pageId, cachedNext).catch(() => {});
}

async function designCheckAnnotationsOnCurrentPage() {
  return (await scanCurrentPage()).annotations;
}

function normaliseCopyText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

async function loadTextFonts(node) {
  const fontName = node.fontName;
  let fonts = [];
  if (fontName === figma.mixed && typeof node.getRangeAllFontNames === "function") {
    fonts = node.getRangeAllFontNames(0, Math.max(1, node.characters.length));
  } else if (fontName && fontName.family && fontName.style) {
    fonts = [fontName];
  }
  const seen = new Set();
  for (const font of fonts) {
    const key = font.family + "\u0000" + font.style;
    if (seen.has(key)) continue;
    seen.add(key);
    await figma.loadFontAsync(font);
  }
}

/** Apply one copy suggestion only after the designer explicitly asks for it.
 *  A finding is usually anchored to the text layer itself, but older findings
 *  can be anchored to a containing frame. In that case, mutate only when the
 *  original text identifies one unambiguous descendant; never guess between
 *  multiple text layers. */
async function applyCopySuggestion(input) {
  const suggestion = String(input && input.suggestion || "").trim();
  if (!suggestion) throw new Error("This finding does not contain a suggested replacement.");

  let anchor = null;
  try { anchor = await figma.getNodeByIdAsync(String(input && input.nodeId || "")); } catch (e) { anchor = null; }
  if (!anchor || !nodeIsOnCurrentPage(anchor)) {
    throw new Error("That text layer is no longer on this page. Refresh the findings and try again.");
  }

  const original = normaliseCopyText(input && input.original);
  let target = null;
  if (anchor.type === "TEXT") {
    if (!original) throw new Error("Couldn't verify the original text. Copy the suggestion instead.");
    if (normaliseCopyText(anchor.characters) !== original) {
      throw new Error("The text changed since this finding was created. Refresh the findings before applying it.");
    }
    target = anchor;
  }
  if (!target && typeof anchor.findAll === "function") {
    if (!original) throw new Error("Couldn't verify the original text. Copy the suggestion instead.");
    const textNodes = anchor.findAll((node) => node.type === "TEXT");
    const matches = original
      ? textNodes.filter((node) => normaliseCopyText(node.characters) === original)
      : textNodes;
    if (matches.length === 1) target = matches[0];
    else if (matches.length > 1) throw new Error("More than one text layer matches this finding. Copy the suggestion instead.");
  }
  if (!target || target.type !== "TEXT") {
    throw new Error("Couldn't identify one text layer for this suggestion. Copy the text instead.");
  }

  // Figma requires every font used by a text node to be loaded before its
  // characters can be changed. This is the most common reason an Apply click
  // appears to do nothing in a plugin.
  await loadTextFonts(target);
  const changed = target.characters !== suggestion;
  if (changed) target.characters = suggestion;
  return { changed, nodeId: target.id, nodeName: target.name };
}

/** The file is the shared copy, so it wins. Per-device records still surface,
 *  which is what keeps verdicts recorded before this change from vanishing. */
async function mergedFeedback(fromFile) {
  const stored = await figma.clientStorage.getAsync(ANNOTATION_FEEDBACK_KEY).catch(() => null);
  const local = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  return Object.assign({}, local, fromFile);
}

async function mergedResolved(fromFile) {
  const fileKey = await currentReviewFileKey().catch(() => null);
  const pageId = figma.currentPage.id;
  const stored = await figma.clientStorage.getAsync(RESOLVED_KEY).catch(() => null);
  const local = Array.isArray(stored) ? stored : [];
  const byFinding = new Map();
  for (const entry of local) {
    if (!entry || !fileKey || entry.file_key !== fileKey) continue;
    if (entry.page_id && entry.page_id !== pageId) continue;
    // Older device records did not store page_id. Their exact file key and a
    // layer on the current page are both required before using that history.
    if (!entry.page_id) {
      const node = await figma.getNodeByIdAsync(entry.node_id).catch(() => null);
      if (!node || !nodeIsOnCurrentPage(node)) continue;
    }
    byFinding.set(entry.finding_id, { ...entry, page_id: pageId, stored_in: "device" });
  }
  for (const entry of fromFile) {
    if (!entry || (entry.file_key && fileKey && entry.file_key !== fileKey) ||
        (entry.page_id && entry.page_id !== pageId)) continue;
    // The scan reads only this page, so legacy shared records have a known
    // origin even when their saved file/page metadata is missing.
    byFinding.set(entry.finding_id, { ...entry, file_key: fileKey, page_id: pageId, stored_in: "file" });
  }
  return [...byFinding.values()]
    .sort((a, b) => (b.resolved_at || 0) - (a.resolved_at || 0))
    .slice(0, RESOLVED_LIMIT);
}

async function reviewHistoryForCurrentPage() {
  const scan = await scanCurrentPage();
  return {
    reviewedDecisions: (await mergedReviewedDecisions(scan.reviewedDecisions)).map((entry) => ({
      file_key: entry.file_key, node_id: entry.node_id, category: entry.category,
      issue_key: entry.issue_key, finding_id: entry.finding_id,
      message: entry.message, reason: entry.reason,
    })),
    resolvedFindings: (await mergedResolved(scan.resolved)).map((entry) => ({
      file_key: entry.file_key, node_id: entry.node_id, finding_id: entry.finding_id,
      // An older record with no key still gets one, so the reviewer can be
      // asked to reuse it for a reworded version of the same issue.
      check: entry.check, issue_key: entry.issue_key || legacyIssueKey(entry.finding_id),
      message: String(entry.message || "").slice(0, 600),
      note: String(entry.note || "").slice(0, 500),
    })),
  };
}

async function currentReviewFileKey() {
  try { if (figma.fileKey) return figma.fileKey; } catch (e) { /* use saved link */ }
  const url = await getStoredFileUrl().catch(() => null);
  const key = fileKeyFromReviewUrl(url);
  if (!key) throw new Error("Save this file's Figma link in Backend settings before recording a review decision.");
  return key;
}

/** A legacy key already names one exact finding, and a finding that old often
 *  has no known check, so the category is left out of its identity. That lets
 *  a reviewer reuse the key under the check it actually ran. */
function reviewedIdentity(record) {
  const issueKey = String(record.issue_key || "");
  const category = issueKey.startsWith("legacy-") ? "" : record.category;
  return [record.file_key, record.node_id, category, issueKey].join("\u0000");
}

/** Same fallback the UI gives a finding with no recorded issue key. */
function legacyIssueKey(findingId) {
  const id = String(findingId || "").toLowerCase().replace(/[^a-z0-9._-]/g, "-");
  return id ? ("legacy-" + id).slice(0, 80) : null;
}

async function deviceReviewedDecisions(fileKey) {
  const stored = await figma.clientStorage.getAsync(REVIEWED_DECISIONS_KEY).catch(() => null);
  const all = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  return { all, records: Array.isArray(all[fileKey]) ? all[fileKey] : [] };
}

async function mergedReviewedDecisions(fromFile) {
  const fileKey = await currentReviewFileKey();
  const local = (await deviceReviewedDecisions(fileKey)).records;
  const byIdentity = new Map();
  for (const record of local) {
    if (record && record.file_key === fileKey && record.page_id === figma.currentPage.id) {
      byIdentity.set(reviewedIdentity(record), { ...record, stored_in: "device" });
    }
  }
  for (const record of fromFile) {
    if (record && record.file_key === fileKey) {
      byIdentity.set(reviewedIdentity(record), { ...record, stored_in: "file" });
    }
  }
  return [...byIdentity.values()].slice(-REVIEWED_LIMIT);
}

async function saveDeviceReviewedDecision(record, remove) {
  const { all, records } = await deviceReviewedDecisions(record.file_key);
  const key = reviewedIdentity(record);
  all[record.file_key] = records.filter((item) => reviewedIdentity(item) !== key);
  if (!remove) all[record.file_key].push({ ...record, stored_in: "device" });
  all[record.file_key] = all[record.file_key].slice(-REVIEWED_LIMIT);
  await figma.clientStorage.setAsync(REVIEWED_DECISIONS_KEY, all);
}

async function markReviewedDecision(input) {
  const fileKey = await currentReviewFileKey();
  const nodeId = String(input && input.node_id || "");
  const category = String(input && input.category || "");
  const issueKey = String(input && input.issue_key || "");
  const findingId = String(input && input.finding_id || "");
  if (!ISSUE_KEY_RE.test(issueKey) || !["flow", "copy", "simplify", "state", "custom", "general"].includes(category)) {
    throw new Error("This finding has no valid issue identity. Run a new check before rejecting it.");
  }
  const node = await figma.getNodeByIdAsync(nodeId).catch(() => null);
  const existing = node && Array.isArray(node.annotations) ? node.annotations : [];
  const at = existing.findIndex((annotation) => findingIdFromAnnotation(annotation) === findingId);
  if (!node || !nodeIsOnCurrentPage(node) || at < 0) {
    throw new Error("This finding is no longer on this page. Refresh Findings and try again.");
  }
  const record = {
    file_key: fileKey,
    page_id: figma.currentPage.id,
    node_id: nodeId,
    category,
    issue_key: issueKey,
    finding_id: findingId,
    message: annotationBodyText(existing[at]).slice(0, 600),
    annotation: copiedAnnotation(existing[at]),
    node_name: node.name,
    reason: String(input.reason || "").trim().slice(0, 500),
    decided_at: Date.now(),
  };
  let savedInFile = false;
  try {
    const onNode = readNodeJson(node, NODE_REVIEWED_KEY, []) || [];
    writeNodeJson(node, NODE_REVIEWED_KEY, onNode.filter((item) => reviewedIdentity(item) !== reviewedIdentity(record)).concat(record));
    savedInFile = true;
  } catch (error) {
    // The document refused the write. Do not claim success unless the local
    // fallback actually persisted; a failed save would let the issue return.
  }
  if (savedInFile) {
    await noteRecordCarrier(figma.currentPage.id, node.id, true).catch(() => {});
    await saveDeviceReviewedDecision(record, true).catch(() => {});
  } else {
    await saveDeviceReviewedDecision(record, false);
  }
  node.annotations = existing.filter((_, index) => index !== at).map(copiedAnnotation);
  return { ...record, stored_in: savedInFile ? "file" : "device" };
}

async function undoReviewedDecision(input) {
  const fileKey = await currentReviewFileKey();
  const record = { ...input, file_key: fileKey };
  const node = await figma.getNodeByIdAsync(String(record.node_id || "")).catch(() => null);
  if (node && nodeIsOnCurrentPage(node) && record.annotation) {
    const existing = Array.isArray(node.annotations) ? node.annotations : [];
    if (!existing.some((annotation) => findingIdFromAnnotation(annotation) === record.finding_id)) {
      node.annotations = existing.concat(copiedAnnotation(record.annotation)).map(copiedAnnotation);
    }
  }
  let removedFromFile = false;
  if (node && nodeIsOnCurrentPage(node)) {
    const onNode = readNodeJson(node, NODE_REVIEWED_KEY, []) || [];
    const next = onNode.filter((item) => reviewedIdentity(item) !== reviewedIdentity(record));
    if (next.length !== onNode.length) {
      writeNodeJson(node, NODE_REVIEWED_KEY, next);
      removedFromFile = true;
      const stillCarries = next.length > 0 ||
        (readNodeJson(node, NODE_RESOLVED_KEY, []) || []).length > 0 ||
        Object.keys(readNodeJson(node, NODE_FEEDBACK_KEY, {}) || {}).length > 0;
      await noteRecordCarrier(figma.currentPage.id, node.id, stillCarries).catch(() => {});
    }
  }
  if (removedFromFile) await saveDeviceReviewedDecision(record, true).catch(() => {});
  else await saveDeviceReviewedDecision(record, true);
}

/** What produced each finding, so the UI can label it and route a follow-up
 *  question back to the review session that raised it. Capped because it grows
 *  once per finding ever applied on this device. */
async function recordFindingIndex(records) {
  if (!records.length) return;
  const stored = await figma.clientStorage.getAsync(FINDING_INDEX_KEY).catch(() => null);
  const index = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  for (const record of records) index[record.finding_id] = record;
  const keys = Object.keys(index);
  if (keys.length > FINDING_INDEX_LIMIT) {
    keys
      .sort((a, b) => (index[a].at || 0) - (index[b].at || 0))
      .slice(0, keys.length - FINDING_INDEX_LIMIT)
      .forEach((key) => { delete index[key]; });
  }
  await storageSet(FINDING_INDEX_KEY, index);
  const byNode = new Map();
  for (const record of records) {
    if (!record.node_id || !ISSUE_KEY_RE.test(record.issue_key || "")) continue;
    if (!byNode.has(record.node_id)) byNode.set(record.node_id, []);
    byNode.get(record.node_id).push(record);
  }
  for (const [nodeId, entries] of byNode) {
    const node = await figma.getNodeByIdAsync(nodeId).catch(() => null);
    if (!node || !nodeIsOnCurrentPage(node)) continue;
    try {
      const existing = readNodeJson(node, NODE_FINDING_INDEX_KEY, {}) || {};
      const live = new Set((Array.isArray(node.annotations) ? node.annotations : [])
        .map(findingIdFromAnnotation).filter(Boolean));
      const next = {};
      for (const id of live) if (existing[id]) next[id] = existing[id];
      for (const entry of entries) next[entry.finding_id] = entry;
      writeNodeJson(node, NODE_FINDING_INDEX_KEY, next);
    } catch (error) {
      // The device index remains available when this installation cannot
      // write shared plugin data to the Figma file.
    }
  }
}

/** `restoring` names findings being put back on purpose (Restore), which must
 *  skip the history filter that would otherwise hold them back. */
async function applyDesignCheckAnnotations(annotations, jobId, restoring, expectedFileKey) {
  if (!figma.annotations) {
    throw new Error("This Figma editor does not expose the annotations API for this file.");
  }
  const fileKey = await currentReviewFileKey();
  if (expectedFileKey && expectedFileKey !== fileKey) {
    throw new Error("This review belongs to a different Figma file. Open that file to add its findings.");
  }
  const scan = await scanCurrentPage();
  const localIndex = await figma.clientStorage.getAsync(FINDING_INDEX_KEY).catch(() => null);
  const findingIndex = { ...(localIndex || {}), ...scan.findingIndex };
  const reviewed = fileKey ? await mergedReviewedDecisions(scan.reviewedDecisions) : [];
  const blocked = new Set(reviewed.map(reviewedIdentity));
  const legacyBlocked = new Set(reviewed.filter((item) =>
    item.issue_key.startsWith("legacy-") && item.finding_id,
  ).map((item) => item.finding_id));
  // Resolved findings stay resolved. Leaving them to the reviewer's judgment
  // brought them straight back whenever the layer was unchanged, which reads
  // as the plugin ignoring the designer. Restore is the way to re-open one.
  const resolvedHistory = await mergedResolved(scan.resolved);
  const resolvedIds = new Set(resolvedHistory.map((item) => item.finding_id));
  for (const item of resolvedHistory) {
    const issueKey = item.issue_key || legacyIssueKey(item.finding_id) || "";
    if ((item.check || issueKey.startsWith("legacy-")) && ISSUE_KEY_RE.test(issueKey || "")) {
      blocked.add(reviewedIdentity({ file_key: fileKey, node_id: item.node_id, category: item.check, issue_key: issueKey }));
    }
  }
  const allowed = new Set(Array.isArray(restoring) ? restoring : []);
  const isSuppressed = (item, nodeId) => {
    if (allowed.has(item.finding_id)) return false;
    if (legacyBlocked.has(item.finding_id) || resolvedIds.has(item.finding_id)) return true;
    return Boolean(item.issue_key) && blocked.has(reviewedIdentity({
      file_key: fileKey, node_id: nodeId, category: item.category, issue_key: item.issue_key,
    }));
  };
  const supplied = Array.isArray(annotations) ? annotations : [];
  const drafts = supplied.filter((item) => !isSuppressed(item, item.node_id));
  let suppressedAfterAnchor = 0;
  const categories = await figma.annotations.getAnnotationCategoriesAsync();
  const designCheckCategoryId = await ensureDesignCheckCategoryId(categories);
  const appliedAt = Date.now();
  const provenance = [];
  const results = [];
  const resolved = [];
  // Resolve every anchor before changing the file. A review cancellation or
  // failure never reaches this method; an apply with stale anchors reports all
  // failures before it writes the remaining valid annotations.
  for (const draft of drafts) {
    let node = null;
    try { node = await figma.getNodeByIdAsync(draft.node_id); } catch (e) { node = null; }
    const requestedNodeId = draft.node_id;
    while (node && !ANNOTATABLE_NODE_TYPES.has(node.type)) node = node.parent;
    if (!node || !ANNOTATABLE_NODE_TYPES.has(node.type)) {
      results.push({ finding_id: draft.finding_id, ok: false, error: "No annotatable containing node is available" });
      continue;
    }
    // Rejections and resolutions are recorded against the layer that carried
    // the annotation, which can be the container a child finding moved up to.
    if (node.id !== requestedNodeId && isSuppressed(draft, node.id)) {
      suppressedAfterAnchor++;
      continue;
    }
    resolved.push({ draft, node, requestedNodeId });
  }
  for (const { draft, node, requestedNodeId } of resolved) {
    try {
      if (await currentReviewFileKey() !== fileKey) {
        throw new Error("The Figma file changed before findings could be added.");
      }
      const existing = Array.isArray(node.annotations) ? node.annotations : [];
      const onNode = readNodeJson(node, NODE_FINDING_INDEX_KEY, {}) || {};
      const semantic = ISSUE_KEY_RE.test(draft.issue_key || "") && !draft.issue_key.startsWith("legacy-");
      const sameIssue = (annotation) => {
        const id = findingIdFromAnnotation(annotation);
        const meta = findingIndex[id] || onNode[id];
        return semantic && id && meta && meta.node_id === node.id &&
          meta.category === draft.category && meta.issue_key === draft.issue_key;
      };
      let index = existing.findIndex((annotation) => findingIdFromAnnotation(annotation) === draft.finding_id);
      if (index < 0 && semantic) index = existing.findIndex(sameIssue);
      // Retain the original ID so ratings, notes, and links survive a rewrite.
      const appliedDraft = index >= 0
        ? { ...draft, finding_id: findingIdFromAnnotation(existing[index]) }
        : draft;
      // Preserve the existing annotation's other attributes when replacing a
      // previous run's finding, so an editor that refuses to create the
      // category doesn't strip whatever category it already had. Human
      // annotations are kept intact by copying the full array below.
      const replacement = index >= 0 ? copiedAnnotation(existing[index]) : {};
      replacement.labelMarkdown = labelMarkdownFor(appliedDraft, Boolean(designCheckCategoryId));
      delete replacement.label;
      if (designCheckCategoryId) replacement.categoryId = designCheckCategoryId;
      const next = existing.flatMap((annotation, i) => {
        if (i === index) return [replacement];
        return sameIssue(annotation) ? [] : [copiedAnnotation(annotation)];
      });
      if (index < 0) next.push(replacement);
      node.annotations = next;
      const record = {
        finding_id: appliedDraft.finding_id,
        node_id: node.id,
        job_id: jobId || null,
        category: draft.category || null,
        issue_key: draft.issue_key || null,
        severity: draft.severity || null,
        at: appliedAt,
      };
      provenance.push(record);
      findingIndex[record.finding_id] = record;
      results.push({
        finding_id: appliedDraft.finding_id,
        ok: true,
        updated: index >= 0,
        applied_node_id: node.id,
        applied_node_name: node.name,
        reanchored: requestedNodeId !== node.id,
      });
    } catch (error) {
      results.push({ finding_id: draft.finding_id, ok: false, error: String((error && error.message) || error) });
    }
  }
  await recordFindingIndex(provenance);
  return {
    applied: results.filter((item) => item.ok).length,
    suppressed: supplied.length - drafts.length + suppressedAfterAnchor,
    updated: results.filter((item) => item.ok && item.updated).length,
    reanchored: results.filter((item) => item.ok && item.reanchored).map((item) => ({
      finding_id: item.finding_id,
      node_id: item.applied_node_id,
      node_name: item.applied_node_name,
    })),
    failed: results.filter((item) => !item.ok),
  };
}

/** File first, device second. Returns where it landed so the UI can say
 *  whether a verdict is team-visible or stranded on this machine. */
async function saveAnnotationFeedback(entry) {
  const clear = entry.rating === null && !String(entry.note || "").trim();
  let node = null;
  try { node = await figma.getNodeByIdAsync(String(entry.node_id || "")); } catch (e) { node = null; }
  if (node) {
    try {
      const map = readNodeJson(node, NODE_FEEDBACK_KEY, {}) || {};
      if (clear) delete map[entry.finding_id];
      else map[entry.finding_id] = Object.assign({}, entry, { stored_in: "file" });
      writeNodeJson(node, NODE_FEEDBACK_KEY, map);
      const stillHasResolved = (readNodeJson(node, NODE_RESOLVED_KEY, []) || []).length > 0;
      await noteRecordCarrier(figma.currentPage.id, node.id,
        Object.keys(map).length > 0 || stillHasResolved || hasNodeReviewedDecisions(node));
      return "file";
    } catch (e) { /* document writes refused — fall through */ }
  }
  // The layer is gone, or this install won't write to the document. Keeping
  // the verdict on this device beats dropping it.
  const stored = await figma.clientStorage.getAsync(ANNOTATION_FEEDBACK_KEY).catch(() => null);
  const all = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  if (clear) delete all[entry.finding_id];
  else all[entry.finding_id] = Object.assign({}, entry, { stored_in: "device" });
  await figma.clientStorage.setAsync(ANNOTATION_FEEDBACK_KEY, all);
  return "device";
}

/** Resolve one finding: the annotation leaves the file, and what it said —
 *  plus whatever verdict the designer gave it — stays in plugin storage. This
 *  is the record a batch delete throws away. */
async function resolveDesignCheckAnnotation(input) {
  if (!figma.annotations) {
    throw new Error("This Figma editor does not expose the annotations API for this file.");
  }
  const findingId = String((input && input.finding_id) || "");
  if (!findingId) throw new Error("A finding id is required to resolve an annotation.");
  let node = null;
  try { node = await figma.getNodeByIdAsync(String((input && input.node_id) || "")); } catch (e) { node = null; }
  if (!node || !nodeIsOnCurrentPage(node)) {
    throw new Error("That finding is no longer on this page. Refresh the list and try again.");
  }
  const existing = Array.isArray(node.annotations) ? node.annotations : [];
  const at = existing.findIndex((annotation) => findingIdFromAnnotation(annotation) === findingId);
  if (at < 0) throw new Error("That finding is no longer on this layer. Refresh the list and try again.");

  const findingIndex = (readNodeJson(node, NODE_FINDING_INDEX_KEY, {}) || {})[findingId] || {};
  const record = {
    finding_id: findingId,
    // The canvas is authoritative for the text: a designer may have edited the
    // annotation since the UI last read it, and the edit is part of the signal.
    message: annotationBodyText(existing[at]),
    node_id: node.id,
    node_name: node.name,
    node_type: node.type,
    job_id: (input && input.job_id) || null,
    check: findingIndex.category || (input && input.check) || null,
    issue_key: findingIndex.issue_key || (input && input.issue_key) || null,
    severity: (input && input.severity) || null,
    rating: (input && input.rating) || null,
    note: String((input && input.note) || ""),
    file_key: await currentReviewFileKey().catch(() => null),
    file_name: figma.root.name,
    page_name: figma.currentPage.name,
    page_id: figma.currentPage.id,
    resolved_at: Date.now(),
  };

  // Store BEFORE removing the annotation, and let a total storage failure
  // throw. Writing second would mean an install with neither backend destroys
  // the annotation and keeps nothing — the outcome this feature exists to
  // prevent. Preference order is file, then device: the record is only useful
  // for improving the checks if someone other than this laptop can read it.
  try {
    record.stored_in = "file";
    const onNode = readNodeJson(node, NODE_RESOLVED_KEY, []) || [];
    writeNodeJson(node, NODE_RESOLVED_KEY, [record].concat(
      onNode.filter((entry) => entry && entry.finding_id !== findingId),
    ));
  } catch (e) {
    record.stored_in = "device";
    const stored = await figma.clientStorage.getAsync(RESOLVED_KEY).catch(() => null);
    const log = [record].concat(Array.isArray(stored) ? stored : []).slice(0, RESOLVED_LIMIT);
    await figma.clientStorage.setAsync(RESOLVED_KEY, log); // throws => no delete
  }

  node.annotations = existing.filter((_, i) => i !== at).map(copiedAnnotation);
  if (record.stored_in === "file") await noteRecordCarrier(figma.currentPage.id, node.id, true);
  const scan = await scanCurrentPage();
  return {
    record,
    annotations: scan.annotations,
    feedback: await mergedFeedback(scan.feedback),
    resolved: await mergedResolved(scan.resolved),
    pageId: figma.currentPage.id,
  };
}

/** Put a resolved annotation back, same finding id and text, and drop its
 *  record. The stored message is what makes this possible at all. */
async function unresolveDesignCheckFinding(findingId, nodeId) {
  let node = null;
  try { node = await figma.getNodeByIdAsync(String(nodeId || "")); } catch (e) { node = null; }
  const onNode = node ? (readNodeJson(node, NODE_RESOLVED_KEY, []) || []) : [];
  const stored = await figma.clientStorage.getAsync(RESOLVED_KEY).catch(() => null);
  const onDevice = Array.isArray(stored) ? stored : [];
  const record = onNode.find((entry) => entry && entry.finding_id === findingId)
    || onDevice.find((entry) => entry && entry.finding_id === findingId);
  if (!record) throw new Error("There is no resolved record for that finding.");

  // Put it back under its original finding id, so a later re-run of the same
  // check matches it in place instead of posting a duplicate.
  const result = await applyDesignCheckAnnotations([{
    finding_id: record.finding_id,
    node_id: record.node_id,
    message: record.message,
    severity: record.severity,
    category: record.check,
    issue_key: record.issue_key,
  }], record.job_id, [record.finding_id]);
  if (!result.applied) {
    throw new Error((result.failed[0] && result.failed[0].error) || "Couldn't restore that annotation.");
  }

  // Drop the record from wherever it was, not only from where we looked first.
  if (node) {
    const left = onNode.filter((entry) => entry && entry.finding_id !== findingId);
    try {
      writeNodeJson(node, NODE_RESOLVED_KEY, left);
      // The layer may still carry a verdict even with no resolutions left, so
      // it only leaves the index when it holds neither.
      const stillHasFeedback = Object.keys(readNodeJson(node, NODE_FEEDBACK_KEY, {}) || {}).length > 0;
      await noteRecordCarrier(figma.currentPage.id, node.id, left.length > 0 || stillHasFeedback || hasNodeReviewedDecisions(node));
    } catch (e) { /* nothing on the layer to clear, or writes refused */ }
  }
  const nextOnDevice = onDevice.filter((entry) => entry && entry.finding_id !== findingId);
  if (nextOnDevice.length !== onDevice.length) {
    await figma.clientStorage.setAsync(RESOLVED_KEY, nextOnDevice).catch(() => {});
  }
  const scan = await scanCurrentPage();
  return {
    resolved: await mergedResolved(scan.resolved),
    annotations: scan.annotations,
    feedback: await mergedFeedback(scan.feedback),
    pageId: figma.currentPage.id,
    result,
  };
}

/** Delete only the annotations that carry CritCheck's stable finding marker.
 * Human annotations and annotations from other tools remain exactly as they are. */
async function deleteDesignCheckAnnotationsOnCurrentPage() {
  if (!figma.annotations) {
    throw new Error("This Figma editor does not expose the annotations API for this file.");
  }
  const results = [];
  const nodes = figma.currentPage.findAll(function (node) {
    return ANNOTATABLE_NODE_TYPES.has(node.type);
  });
  for (const node of nodes) {
    try {
      const existing = Array.isArray(node.annotations) ? node.annotations : [];
      const removed = existing.filter(function (annotation) {
        return Boolean(findingIdFromAnnotation(annotation));
      });
      if (!removed.length) continue;
      node.annotations = existing
        .filter(function (annotation) { return !findingIdFromAnnotation(annotation); })
        .map(copiedAnnotation);
      results.push({
        node_id: node.id,
        node_name: node.name,
        deleted: removed.length,
      });
    } catch (error) {
      results.push({
        node_id: node.id,
        node_name: node.name,
        deleted: 0,
        error: String((error && error.message) || error),
      });
    }
  }
  return {
    deleted: results.reduce(function (total, result) { return total + result.deleted; }, 0),
    failed: results.filter(function (result) { return result.error; }),
    nodes: results,
  };
}

/** UTF-8 byte length. String.length counts UTF-16 units, which undercounts
 *  every non-ASCII character — and annotation text carries em dashes and
 *  curly quotes as a matter of course, so a char-count guard would wave
 *  through a payload Figma then rejects. No TextEncoder in this sandbox. */
function utf8Length(value) {
  const text = String(value);
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) { bytes += 4; i += 1; } // surrogate pair
    else bytes += 3;
  }
  return bytes;
}

/** Absent, unreadable and corrupt all mean "nothing recorded here" — a parse
 *  failure on one layer must not take out the page scan. */
function readNodeJson(node, key, fallback) {
  try {
    const raw = node.getSharedPluginData(PLUGIN_DATA_NAMESPACE, key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (e) {
    return fallback;
  }
}

function writeNodeJson(node, key, value) {
  const payload = JSON.stringify(value);
  if (utf8Length(payload) > MAX_PLUGIN_DATA_BYTES) {
    throw new Error("This layer's CritCheck record has reached Figma's 100 kB limit.");
  }
  node.setSharedPluginData(PLUGIN_DATA_NAMESPACE, key, payload);
}

function nodeIsOnCurrentPage(node) {

  for (let n = node; n; n = n.parent) if (n === figma.currentPage) return true;
  return false;
}

async function postAnnotationList() {
  const scan = await scanCurrentPage().catch(() => ({ annotations: [], feedback: {}, resolved: [], reviewedDecisions: [], findingIndex: {} }));
  const localIndex = await figma.clientStorage.getAsync(FINDING_INDEX_KEY).catch(() => null);
  figma.ui.postMessage({
    type: "annotations",
    annotations: scan.annotations,
    annotationFeedback: await mergedFeedback(scan.feedback),
    resolved: await mergedResolved(scan.resolved),
    reviewedDecisions: await mergedReviewedDecisions(scan.reviewedDecisions).catch(() => []),
    findingIndex: { ...(localIndex && typeof localIndex === "object" ? localIndex : {}), ...scan.findingIndex },
    pageId: figma.currentPage.id,
  });
}

async function pushState() {
  // Every read is individually guarded: the state message must ALWAYS reach
  // the UI, carrying whatever Figma was willing to give plus the first error.
  let firstErr = null;
  const grab = (label, fn, fallback) => {
    try { return fn(); } catch (e) {
      if (!firstErr) firstErr = label + " (" + ((e && e.message) || e) + ")";
      return fallback;
    }
  };
  const settings = await figma.clientStorage.getAsync(SETTINGS_KEY).catch(() => null);
  const lastJob = await figma.clientStorage.getAsync(LAST_JOB_KEY).catch(() => null);
  const history = await figma.clientStorage.getAsync(REVIEW_HISTORY_KEY).catch(() => []);
  const findingIndex = await figma.clientStorage.getAsync(FINDING_INDEX_KEY).catch(() => null);
  const fileUrl = await getStoredFileUrl().catch(() => null);
  figma.ui.postMessage({
    type: "state",
    // figma.fileKey needs enablePrivatePluginApi and an org-private install;
    // otherwise the UI falls back to asking for the file link once.
    fileKey: grab("fileKey", () => figma.fileKey || null, null),
    fileUrl: fileUrl || null,
    fileName: grab("fileName", () => figma.root.name, ""),
    pageId: grab("pageId", () => figma.currentPage.id, ""),
    pageName: grab("pageName", () => figma.currentPage.name, ""),
    editorType: grab("editorType", () => figma.editorType || null, null),
    selection: grab("selection", selectionSummary, []),
    pageSections: grab("pageSections", pageSectionSummary, []),
    settings: settings || null,
    lastJob: lastJob || null,
    history: Array.isArray(history) ? history : [],
    findingIndex: findingIndex && typeof findingIndex === "object" ? findingIndex : {},
    err: firstErr,
  });
}

figma.on("selectionchange", () => {
  // The Whole page list rides along so frames added after the plugin opened are
  // included; creating or moving a frame changes the selection.
  let pageSections;
  try { pageSections = pageSectionSummary(); } catch (e) { pageSections = undefined; }
  figma.ui.postMessage({ type: "selection", selection: selectionSummary(), pageSections });
});
figma.on("currentpagechange", async () => {
  await pushState();
  await postAnnotationList();
});

figma.ui.onmessage = async (msg) => {
  if (!msg || typeof msg !== "object") return;
  switch (msg.type) {
    case "init":
      // Read cheap state first so New check can render immediately. The page
      // walk continues in the background; the UI knows it is in flight and
      // will reuse its result if Findings is opened before it completes.
      await pushState();
      figma.ui.postMessage({ type: "annotations-loading" });
      postAnnotationList();
      break;
    case "save-settings":
      await storageSet(SETTINGS_KEY, msg.settings || null);
      break;
    case "save-file-url":
      await setStoredFileUrl(String(msg.url || ""));
      break;
    case "save-last-job":
      // Completed jobs remain here so closing/reopening restores the
      // conversation. Only an explicit new conversation clears it.
      await storageSet(LAST_JOB_KEY, msg.job || null);
      break;
    case "save-history": {
      const entry = msg.entry;
      if (!entry || typeof entry !== "object" || !entry.id) break;
      try {
        const stored = await figma.clientStorage.getAsync(REVIEW_HISTORY_KEY).catch(() => []);
        const previous = Array.isArray(stored) ? stored : [];
        // One entry represents an entire review/Ask conversation. Re-running a
        // reply updates that entry instead of littering history with fragments.
        const history = [entry]
          .concat(previous.filter((item) => item && item.id !== entry.id))
          .slice(0, HISTORY_LIMIT);
        await figma.clientStorage.setAsync(REVIEW_HISTORY_KEY, history);
        figma.ui.postMessage({ type: "history-saved", history });
      } catch (error) {
        figma.ui.postMessage({
          type: "history-save-error",
          error: String((error && error.message) || error || "Unknown storage error"),
        });
      }
      break;
    }
    case "apply-annotations": {
      try {
        if (typeof msg.fileKey !== "string" || !msg.fileKey) {
          throw new Error("The review's Figma file identity is missing. Run the check again.");
        }
        const result = await applyDesignCheckAnnotations(msg.annotations, msg.jobId, undefined, msg.fileKey);
        // Publish the refreshed list before the completion status so the UI
        // cannot show "added" while still displaying the pre-apply findings.
        await postAnnotationList();
        figma.ui.postMessage({ type: "annotations-applied", result });
      } catch (error) {
        figma.ui.postMessage({
          type: "annotations-applied",
          result: { applied: 0, updated: 0, reanchored: [], failed: [{ error: String((error && error.message) || error) }] },
        });
      }
      break;
    }
    case "apply-copy-suggestion": {
      const findingId = msg.findingId || null;
      try {
        const result = await applyCopySuggestion(msg);
        // The text mutation can change the finding's anchor content, so send a
        // fresh list before reporting success to the UI.
        await postAnnotationList();
        figma.ui.postMessage({ type: "copy-suggestion-applied", finding_id: findingId, ...result });
      } catch (error) {
        figma.ui.postMessage({
          type: "copy-suggestion-apply-failed",
          finding_id: findingId,
          error: String((error && error.message) || error || "Couldn't apply the suggested text."),
        });
      }
      break;
    }
    case "delete-design-check-annotations": {
      try {
        const result = await deleteDesignCheckAnnotationsOnCurrentPage();
        figma.ui.postMessage({ type: "design-check-annotations-deleted", result });
      } catch (error) {
        figma.ui.postMessage({
          type: "design-check-annotations-deleted",
          result: { deleted: 0, failed: [{ error: String((error && error.message) || error) }], nodes: [] },
        });
      }
      break;
    }
    case "list-annotations":
      await postAnnotationList();
      break;
    case "load-review-history": {
      try {
        const history = await reviewHistoryForCurrentPage();
        figma.ui.postMessage({
          type: "review-history",
          requestId: msg.requestId,
          ...history,
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "review-history-error",
          requestId: msg.requestId,
          error: String((error && error.message) || error),
        });
      }
      break;
    }
    case "mark-reviewed-decision": {
      try {
        const record = await markReviewedDecision(msg.finding);
        const scan = await scanCurrentPage();
        figma.ui.postMessage({
          type: "reviewed-decision-saved", record,
          annotations: scan.annotations,
          pageId: figma.currentPage.id,
          reviewedDecisions: await mergedReviewedDecisions(scan.reviewedDecisions),
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "reviewed-decision-error",
          finding_id: msg.finding && msg.finding.finding_id,
          error: String((error && error.message) || error),
        });
      }
      break;
    }
    case "undo-reviewed-decision": {
      try {
        await undoReviewedDecision(msg.decision);
        const scan = await scanCurrentPage();
        figma.ui.postMessage({
          type: "reviewed-decision-undone", finding_id: msg.decision && msg.decision.finding_id,
          annotations: scan.annotations,
          pageId: figma.currentPage.id,
          reviewedDecisions: await mergedReviewedDecisions(scan.reviewedDecisions),
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "reviewed-decision-error",
          finding_id: msg.decision && msg.decision.finding_id,
          error: String((error && error.message) || error),
        });
      }
      break;
    }
    case "focus-annotation": {
      // Selecting the node is what makes Figma reveal its annotation in the
      // right-hand panel, so this both jumps the viewport AND opens the text.
      let node = null;
      try { node = await figma.getNodeByIdAsync(String(msg.nodeId || "")); } catch (e) { node = null; }
      if (!node || !nodeIsOnCurrentPage(node)) {
        figma.ui.postMessage({
          type: "annotation-focus-failed",
          finding_id: msg.findingId || null,
          error: "That finding is no longer on this page. Refresh the list and try again.",
        });
        break;
      }
      try {
        figma.currentPage.selection = [node];
        figma.viewport.scrollAndZoomIntoView([node]);
        figma.viewport.zoom = Math.min(figma.viewport.zoom, MAX_ANNOTATION_FOCUS_ZOOM);
        figma.ui.postMessage({ type: "annotation-focused", finding_id: msg.findingId || null });
      } catch (error) {
        figma.ui.postMessage({
          type: "annotation-focus-failed",
          finding_id: msg.findingId || null,
          error: String((error && error.message) || error),
        });
      }
      break;
    }
    case "save-annotation-feedback": {
      const entry = msg.feedback;
      if (!entry || typeof entry !== "object" || !entry.finding_id) break;
      try {
        // Deliberately last-write-wins per finding: this is the designer's
        // current verdict on one annotation, not an audit log of every click.
        const storedIn = await saveAnnotationFeedback(entry);
        figma.ui.postMessage({
          type: "annotation-feedback-saved",
          finding_id: entry.finding_id,
          requestId: msg.requestId,
          stored_in: storedIn,
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "annotation-feedback-save-error",
          finding_id: entry.finding_id,
          requestId: msg.requestId,
          error: String((error && error.message) || error || "Unknown storage error"),
        });
      }
      break;
    }
    case "resolve-annotation": {
      try {
        const update = await resolveDesignCheckAnnotation(msg.finding);
        figma.ui.postMessage({
          type: "annotation-resolved",
          record: update.record,
          annotations: update.annotations,
          annotationFeedback: update.feedback,
          resolved: update.resolved,
          pageId: update.pageId,
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "annotation-resolve-failed",
          finding_id: (msg.finding && msg.finding.finding_id) || null,
          error: String((error && error.message) || error),
        });
      }
      break;
    }
    case "unresolve-annotation": {
      try {
        const update = await unresolveDesignCheckFinding(String(msg.findingId || ""), msg.nodeId);
        figma.ui.postMessage({
          type: "annotation-unresolved",
          finding_id: String(msg.findingId || ""),
          annotations: update.annotations,
          annotationFeedback: update.feedback,
          resolved: update.resolved,
          pageId: update.pageId,
        });
      } catch (error) {
        figma.ui.postMessage({
          type: "annotation-resolve-failed",
          finding_id: msg.findingId || null,
          error: String((error && error.message) || error),
        });
      }
      break;
    }
    case "check-scope": {
      // The backend reports which nodes a running review has touched, but only
      // the Plugin API can say whether they sit inside what the user selected —
      // reads are usually the selection's CHILDREN, whose ids look unrelated.
      const scope = new Set(msg.scopeIds || []);
      const outside = new Map();
      for (const id of msg.readIds || []) {
        if (scope.has(id)) continue;
        let node = null;
        try { node = await figma.getNodeByIdAsync(id); } catch (e) { node = null; }
        // An id we can't resolve (deleted, or on an unloaded page) proves
        // nothing — staying quiet beats crying wolf mid-review.
        if (!node) continue;
        // In scope if ANY ancestor was selected: a run scoped to a section reads
        // its frames, and one scoped to frames reads their layers.
        if (ancestorIds(node).some((ancestorId) => scope.has(ancestorId))) continue;
        const target = scopeTarget(node);
        if (!outside.has(target.id)) outside.set(target.id, target.name);
      }
      figma.ui.postMessage({
        type: "scope-check",
        outside: Array.from(outside, ([id, name]) => ({ id, name })),
      });
      break;
    }
    case "notify":
      figma.notify(String(msg.message || ""), { error: !!msg.error });
      break;
    case "resize":
      figma.ui.resize(
        Math.min(1400, Math.max(420, msg.width | 0)),
        Math.min(1400, Math.max(520, msg.height | 0)),
      );
      break;
  }
};

/** Inert inside Figma's plugin sandbox, which has no CommonJS. It exists so the
 *  contract test can require this file and call these directly, instead of
 *  reading it off disk and evaluating the string. */
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    selectionSummary,
    pageSectionSummary,
    frameCount,
    fileKeyFromReviewUrl,
    getStoredFileUrl,
    setStoredFileUrl,
    scopeTarget,
    labelMarkdownFor,
    findingIdFromAnnotation,
    annotationBodyText,
    designCheckAnnotationsOnCurrentPage,
    scanCurrentPage,
    utf8Length,
    resolvedIndexFor,
    readDocRecordIndex,
    saveAnnotationFeedback,
    markReviewedDecision,
    undoReviewedDecision,
    mergedReviewedDecisions,
    mergedResolved,
    reviewHistoryForCurrentPage,
    applyDesignCheckAnnotations,
    resolveDesignCheckAnnotation,
    unresolveDesignCheckFinding,
    deleteDesignCheckAnnotationsOnCurrentPage,
  };
}
