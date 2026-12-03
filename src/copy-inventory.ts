import type { EvidenceScope, SimplifiedNode } from "./types.js";
import { ancestorsOf } from "./inventory-shared.js";

const SCREEN_TYPES = new Set(["FRAME", "COMPONENT", "COMPONENT_SET"]);

/** Reuse a complete coherent-root read for a later focused inventory request.
 * Includes the target subtree plus its ancestor chain so frame ownership and
 * inherited annotations/component exclusions remain identical to a fresh
 * scoped read. Returns null when the target is absent or the cached root was
 * truncated (a partial root cannot prove descendant completeness). */
export function sliceCopyInventoryScope(
  source: EvidenceScope,
  targetId: string,
): EvidenceScope | null {
  if (source.depthLimited || (source.truncated ?? 0) > 0) return null;
  const byId = new Map(source.nodes.map((node) => [node.id, node]));
  const target = byId.get(targetId);
  if (!target) return null;

  const included = new Set<string>();
  let ancestor: SimplifiedNode | undefined = target;
  while (ancestor && !included.has(ancestor.id)) {
    included.add(ancestor.id);
    ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined;
  }
  const children = new Map<string, SimplifiedNode[]>();
  for (const node of source.nodes) {
    if (!node.parentId) continue;
    const siblings = children.get(node.parentId) ?? [];
    siblings.push(node);
    children.set(node.parentId, siblings);
  }
  const stack = [target];
  while (stack.length) {
    const node = stack.pop()!;
    if (included.has(node.id) && node.id !== target.id) continue;
    included.add(node.id);
    stack.push(...(children.get(node.id) ?? []));
  }
  return {
    id: target.id,
    name: target.name,
    nodes: source.nodes.filter((node) => included.has(node.id)),
    truncated: 0,
  };
}

export interface CopyOccurrence {
  nodeId: string;
  frameId: string;
  frameName: string;
  authorship?: "overridden-instance-text";
  annotations?: string[];
}

interface CopyStringGroup {
  text: string;
  occurrenceCount: number;
  occurrences: CopyOccurrence[];
  occurrencesOmitted?: number;
  components?: string[];
}

interface CopyContextGroup {
  text: string;
  occurrenceCount: number;
  components?: string[];
  frames: Array<{ frameId: string; frameName: string }>;
  framesOmitted?: number;
}

type CopySignalSource = "authored" | "instance-specific" | "component-context";

interface CopySignalString {
  text: string;
  sources: CopySignalSource[];
  occurrenceCount: number;
  occurrences: CopyOccurrence[];
}

const GENERIC_STANDALONE_LABELS = new Set([
  "click here",
  "here",
  "learn more",
  "more info",
  "more information",
  "read more",
]);
// Written as a literal so the pattern is fixed at parse time rather than
// assembled at runtime. Keep the alternation alphabetically loose but grouped.
const STATUS_TERM_RE =
  /\b(inactive|invalid|active|disabled|enabled|unavailable|available|failed|error|pending|connected|disconnected|draft|published|archived)\b/gi;
const MONTH_NAME =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|" +
  "Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const ABSOLUTE_DATE_TIME_RE = new RegExp(
  `\\b${MONTH_NAME}\\s+\\d{1,2}(?:,?\\s+\\d{4})?,?\\s+` +
    `(\\d{1,2}):\\d{2}(?::\\d{2})?(\\s*)(AM|PM)(?:\\s*(\\([A-Z]{2,5}\\)|[A-Z]{2,5}))?`,
  "i",
);

function normalizedCopy(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function dateTimeFormatViolations(text: string): string[] {
  const match = ABSOLUTE_DATE_TIME_RE.exec(text);
  if (!match) return [];
  const matched = match[0];
  const timeOffset = matched.search(/\d{1,2}:\d{2}/);
  const datePart = timeOffset >= 0 ? matched.slice(0, timeOffset).trim() : "";
  const violations: string[] = [];
  if (datePart && !datePart.endsWith(",")) violations.push("missing-comma-before-time");
  if (match[1].length > 1 && match[1].startsWith("0")) violations.push("leading-zero-hour");
  if (!match[2]) violations.push("missing-space-before-meridiem");
  if (match[4]?.startsWith("(")) violations.push("parenthesized-time-zone");
  return violations;
}

/** Deterministic candidates for common mechanical misses. These are deliberately
 * signals, never verdicts: rendering, semantics, authorship, and an authoritative
 * winner still have to be verified by the reviewer. */
function buildMechanicalSignals(
  authored: Map<string, CopyStringGroup>,
  context: Map<string, CopyStringGroup>,
  maxOccurrencesPerString: number,
  maxInstanceSpecificOccurrences: number,
) {
  const byText = new Map<string, CopySignalString>();
  const add = (group: CopyStringGroup, source: CopySignalSource) => {
    let signal = byText.get(group.text);
    if (!signal) {
      signal = { text: group.text, sources: [], occurrenceCount: 0, occurrences: [] };
      byText.set(group.text, signal);
    }
    if (!signal.sources.includes(source)) signal.sources.push(source);
    signal.occurrenceCount += group.occurrenceCount;
    const seen = new Set(signal.occurrences.map((occurrence) => occurrence.nodeId));
    for (const occurrence of group.occurrences) {
      if (signal.occurrences.length >= maxOccurrencesPerString) break;
      if (!seen.has(occurrence.nodeId)) {
        signal.occurrences.push(occurrence);
        seen.add(occurrence.nodeId);
      }
    }
  };
  for (const group of authored.values()) add(group, "authored");
  for (const group of context.values()) {
    add(
      group,
      group.occurrenceCount <= maxInstanceSpecificOccurrences
        ? "instance-specific"
        : "component-context",
    );
  }

  const strings = [...byText.values()];
  const genericStandaloneLabels = strings.filter((item) =>
    GENERIC_STANDALONE_LABELS.has(normalizedCopy(item.text)),
  );

  const caseBuckets = new Map<string, CopySignalString[]>();
  for (const item of strings) {
    const key = normalizedCopy(item.text);
    const bucket = caseBuckets.get(key) ?? [];
    bucket.push(item);
    caseBuckets.set(key, bucket);
  }
  const caseVariants = [...caseBuckets.entries()]
    .filter(([, variants]) => variants.length > 1)
    .map(([normalized, variants]) => ({ normalized, variants }));

  const statusBuckets = new Map<
    string,
    { terms: Set<string>; variants: CopySignalString[] }
  >();
  for (const item of strings) {
    const normalized = normalizedCopy(item.text);
    const terms = [...normalized.matchAll(STATUS_TERM_RE)].map((match) => match[1]);
    if (!terms.length) continue;
    const template = normalized.replace(STATUS_TERM_RE, "{status}");
    const bucket = statusBuckets.get(template) ?? { terms: new Set(), variants: [] };
    terms.forEach((term) => bucket.terms.add(term));
    bucket.variants.push(item);
    statusBuckets.set(template, bucket);
  }
  const statusTermVariants = [...statusBuckets.entries()]
    .filter(([, bucket]) => bucket.terms.size > 1 && bucket.variants.length > 1)
    .map(([template, bucket]) => ({
      template,
      terms: [...bucket.terms],
      variants: bucket.variants,
    }));

  const dateTimeFormatCandidates = strings.flatMap((item) => {
    const violations = dateTimeFormatViolations(item.text);
    return violations.length
      ? [{
          ...item,
          violations,
          canonicalFormat: "Jun 10, 2026, 4:09:25 PM PDT",
        }]
      : [];
  });

  return {
    candidateOnly: true,
    genericStandaloneLabels,
    caseVariants,
    statusTermVariants,
    dateTimeFormatCandidates,
  };
}

function textWasOverridden(node: SimplifiedNode): boolean {
  if (!node.overridden) return false;
  const fields = node.overriddenFields;
  // Some Figma payloads report an override node without field names. Preserve
  // it as authored rather than silently hiding a designer's local copy.
  if (!fields?.length) return true;
  return fields.some((field) => /characters|text|componentpropert/i.test(field));
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

function occurrenceFor(
  node: SimplifiedNode,
  scope: EvidenceScope,
  byId: Map<string, SimplifiedNode>,
  authored: boolean,
): CopyOccurrence | null {
  const path = ancestorsOf(node, byId);
  if (path.some((ancestor) => ancestor.component?.excluded)) return null;
  const frame = path.find((ancestor) => SCREEN_TYPES.has(ancestor.type)) ?? path[0] ?? node;
  const instance = [...path].reverse().find((ancestor) => ancestor.type === "INSTANCE");
  const annotations = uniqueStrings(path.flatMap((ancestor) => ancestor.annotations ?? []));
  return {
    nodeId: node.id,
    frameId: frame.id,
    frameName: frame.name,
    ...(authored && node.inInstance ? { authorship: "overridden-instance-text" as const } : {}),
    ...(annotations.length ? { annotations } : {}),
  };
}

function addOccurrence(
  groups: Map<string, CopyStringGroup>,
  text: string,
  occurrence: CopyOccurrence,
  maxOccurrencesPerString: number,
): void {
  let group = groups.get(text);
  if (!group) {
    group = { text, occurrenceCount: 0, occurrences: [] };
    groups.set(text, group);
  }
  group.occurrenceCount++;
  if (group.occurrences.length < maxOccurrencesPerString) {
    group.occurrences.push(occurrence);
  }
  const omitted = group.occurrenceCount - group.occurrences.length;
  if (omitted) group.occurrencesOmitted = omitted;
  else delete group.occurrencesOmitted;
}

/**
 * Build a loss-aware copy-only payload from already-simplified Figma roots.
 * Every visible non-loose text occurrence is counted. Exact repeated strings
 * are stored once with bounded occurrence metadata, which preserves copy
 * coverage and anchors without repeating component-default text hundreds of
 * times in the model context.
 */
export function buildCopyInventory(
  scopes: EvidenceScope[],
  maxOccurrencesPerString = 4,
  maxInstanceSpecificOccurrences = 3,
) {
  if (!Number.isInteger(maxOccurrencesPerString) || maxOccurrencesPerString < 1) {
    throw new Error("maxOccurrencesPerString must be a positive integer");
  }
  if (!Number.isInteger(maxInstanceSpecificOccurrences) || maxInstanceSpecificOccurrences < 1) {
    throw new Error("maxInstanceSpecificOccurrences must be a positive integer");
  }
  const authored = new Map<string, CopyStringGroup>();
  const context = new Map<string, CopyStringGroup>();
  let textOccurrences = 0;
  let authoredOccurrences = 0;
  let componentContextOccurrences = 0;
  let omittedLoose = 0;
  let omittedExcludedComponent = 0;
  let omittedBlank = 0;
  let nodesScanned = 0;
  let truncatedNodes = 0;

  for (const scope of scopes) {
    nodesScanned += scope.nodes.length;
    truncatedNodes += scope.truncated ?? 0;
    const byId = new Map(scope.nodes.map((node) => [node.id, node]));
    for (const node of scope.nodes) {
      if (node.text === undefined) continue;
      if (!node.text.trim()) {
        omittedBlank++;
        continue;
      }
      if (node.looseObject) {
        omittedLoose++;
        continue;
      }
      const path = ancestorsOf(node, byId);
      if (path.some((ancestor) => ancestor.component?.excluded)) {
        omittedExcludedComponent++;
        continue;
      }
      const isAuthored = !node.inInstance || textWasOverridden(node);
      const occurrence = occurrenceFor(node, scope, byId, isAuthored);
      if (!occurrence) {
        omittedExcludedComponent++;
        continue;
      }
      textOccurrences++;
      if (isAuthored) {
        authoredOccurrences++;
        addOccurrence(authored, node.text, occurrence, maxOccurrencesPerString);
      } else {
        componentContextOccurrences++;
        addOccurrence(context, node.text, occurrence, maxOccurrencesPerString);
        const path = ancestorsOf(node, byId);
        const instance = [...path].reverse().find((ancestor) => ancestor.type === "INSTANCE");
        if (instance?.component?.name) {
          const group = context.get(node.text)!;
          group.components = uniqueStrings([...(group.components ?? []), instance.component.name]);
        }
      }
    }
  }

  const instanceSpecificStrings = [...context.values()].filter(
    (group) => group.occurrenceCount <= maxInstanceSpecificOccurrences,
  );
  const repeatedComponentContextStrings = [...context.values()].filter(
    (group) => group.occurrenceCount > maxInstanceSpecificOccurrences,
  );
  const compactComponentContextStrings: CopyContextGroup[] = repeatedComponentContextStrings.map(
    (group) => {
      const frames = [...new Map(
        group.occurrences.map((occurrence) => [
          occurrence.frameId,
          { frameId: occurrence.frameId, frameName: occurrence.frameName },
        ]),
      ).values()];
      const omitted = Math.max(0, group.occurrenceCount - frames.length);
      return {
        text: group.text,
        occurrenceCount: group.occurrenceCount,
        ...(group.components?.length ? { components: group.components } : {}),
        frames,
        ...(omitted ? { framesOmitted: omitted } : {}),
      };
    },
  );
  return {
    summary: {
      scopes: scopes.length,
      nodesScanned,
      textOccurrences,
      uniqueAuthoredStrings: authored.size,
      authoredOccurrences,
      uniqueComponentContextStrings: context.size,
      componentContextOccurrences,
      uniqueInstanceSpecificStrings: instanceSpecificStrings.length,
      uniqueRepeatedComponentContextStrings: repeatedComponentContextStrings.length,
      omittedLoose,
      omittedExcludedComponent,
      omittedBlank,
      truncatedNodes,
      complete: truncatedNodes === 0 && !scopes.some((scope) => scope.depthLimited),
      ...(scopes.some((scope) => scope.depthLimited) ? { depthLimited: true } : {}),
      maxOccurrencesPerString,
      maxInstanceSpecificOccurrences,
    },
    // Signals precede the large inventories intentionally. Headless SDKs may
    // persist an oversized JSON result as one unpageable line; putting the
    // deterministic lead list first keeps it readable instead of losing it at
    // the tail after component context.
    mechanicalSignals: buildMechanicalSignals(
      authored,
      context,
      maxOccurrencesPerString,
      maxInstanceSpecificOccurrences,
    ),
    authoredStrings: [...authored.values()],
    instanceSpecificStrings,
    componentContextStrings: compactComponentContextStrings,
  };
}
