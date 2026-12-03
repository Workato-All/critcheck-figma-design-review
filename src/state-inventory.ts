import type { EvidenceScope, FigmaBox, SimplifiedNode } from "./types.js";
import { ancestorsOf, inheritedAnnotations, sourceOf, unique, variantLabels, type OccurrenceSource } from "./inventory-shared.js";

const STATE_VARIANT_LABEL_KEYS = /title|description/i;

const SCREEN_TYPES = new Set(["FRAME", "COMPONENT", "COMPONENT_SET"]);
const CONTROL_RE = /\b(button|link|input|field|select|checkbox|radio|toggle|switch|tab|menu|modal|dialog|drawer|toast|banner|dropdown|combobox|search|stepper)\b/i;
const CONTEXT_NAME_RE = /\b(rule|note|spec|requirement|logic|annotation|flowstarter|flow starter|context)\b/i;
const REQUIREMENT_RE = /\b(must|should|always|never|required|requirement|rule|when|if|at least|only if|cannot|can[’']?t)\b/i;
const EXPLICIT_RULE_RE = /(?:^|[.!?]\s*)(?:when|if)\b|\b(?:must|should|always|never|at least|only if)\b/i;
const ERROR_RE = /\b(error|failed?|failure|invalid|unable|couldn[’']?t|cannot|can[’']?t|problem|issue)\b/i;
const LOADING_RE = /\b(loading|pending|processing|progress|waiting|connecting|authori[sz]ing|syncing|uploading|importing)\b/i;
const SUCCESS_RE = /\b(success|successful|connected|complete(?:d)?|done|ready|saved|created|approved)\b/i;
const PARTIAL_RE = /\b(partial|not all|some .* failed|at least one .* failed|incomplete|remaining)\b/i;
const EMPTY_RE = /\b(empty|no (?:results?|items?|data|apps?|files?|records?|connections?)|nothing (?:here|found|available))\b/i;
const PERMISSION_RE = /\b(permission|access denied|unauthori[sz]ed|forbidden|sign in|log in|reauthori[sz]e|consent)\b/i;
const VALIDATION_RE = /\b(validation|invalid|required|doesn[’']?t match|must contain|too (?:long|short)|email|password)\b/i;
const DESTRUCTIVE_RE = /\b(disconnect|remove|delete|revoke|discard|deactivate|archive)\b/i;
const EXTERNAL_RE = /\b(oauth|saml|google|microsoft|external|provider|browser|new window|window closes|redirect|return to)\b/i;
const TIMEOUT_RE = /\b(timeout|timed out|expired|expiry|taking longer)\b/i;
const CANCELLATION_RE = /\b(cancel|stop|abandon|close)\b/i;
const STATE_WORD_RE = /\b(default|empty|loading|pending|error|failed?|invalid|success|connected|complete|partial|permission|disabled|timeout|expired|cancel(?:led)?|disconnect(?:ed)?)\b/gi;

type StateMarker =
  | "loading"
  | "error"
  | "success"
  | "partial"
  | "empty"
  | "permission"
  | "validation"
  | "destructive"
  | "external-handoff"
  | "timeout"
  | "cancellation";

interface StateOccurrence {
  nodeId: string;
  nodeName: string;
  box?: FigmaBox;
  source: OccurrenceSource;
  annotations?: string[];
}

interface StateTextGroup {
  text: string;
  occurrenceCount: number;
  occurrences: StateOccurrence[];
  occurrencesOmitted?: number;
}

interface StateControl {
  nodeId: string;
  nodeName: string;
  componentName?: string;
  variant?: string;
  labels: Set<string>;
  box?: FigmaBox;
  annotations?: string[];
}

interface StateAnnotation {
  nodeId: string;
  nodeName: string;
  labels: string[];
}

interface StateSurface {
  id: string;
  name: string;
  type: string;
  box?: FigmaBox;
  nodes: number;
  texts: Map<string, StateTextGroup>;
  controls: Map<string, StateControl>;
  annotations: StateAnnotation[];
}

function searchableControl(node: SimplifiedNode): string {
  return [node.name, node.component?.name, node.component?.variant].filter(Boolean).join(" ");
}

function compactControl(control: StateControl) {
  return {
    nodeId: control.nodeId,
    nodeName: control.nodeName,
    labels: unique([...control.labels, ...variantLabels(control.variant, STATE_VARIANT_LABEL_KEYS)]).slice(0, 8),
    ...(control.componentName ? { componentName: control.componentName } : {}),
    ...(control.variant ? { variant: control.variant } : {}),
    ...(control.box ? { box: control.box } : {}),
    ...(control.annotations?.length ? { annotations: control.annotations } : {}),
  };
}

function markersFor(value: string): StateMarker[] {
  const markers: StateMarker[] = [];
  if (LOADING_RE.test(value)) markers.push("loading");
  if (ERROR_RE.test(value)) markers.push("error");
  if (SUCCESS_RE.test(value)) markers.push("success");
  if (PARTIAL_RE.test(value)) markers.push("partial");
  if (EMPTY_RE.test(value)) markers.push("empty");
  if (PERMISSION_RE.test(value)) markers.push("permission");
  if (VALIDATION_RE.test(value)) markers.push("validation");
  if (DESTRUCTIVE_RE.test(value)) markers.push("destructive");
  if (EXTERNAL_RE.test(value)) markers.push("external-handoff");
  if (TIMEOUT_RE.test(value)) markers.push("timeout");
  if (CANCELLATION_RE.test(value)) markers.push("cancellation");
  return markers;
}

function familyKey(name: string): string {
  return name
    .toLocaleLowerCase()
    .replace(STATE_WORD_RE, " ")
    .replace(/\b(?:state|variant|screen|frame|copy|v\d+)\b/g, " ")
    .replace(/\b\d+\b/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactText(group: StateTextGroup) {
  return {
    text: group.text,
    occurrenceCount: group.occurrenceCount,
    occurrences: group.occurrences,
    ...(group.occurrencesOmitted ? { occurrencesOmitted: group.occurrencesOmitted } : {}),
  };
}

/**
 * Build a compact, loss-accounted evidence index for the focused State check.
 *
 * The inventory separates screen-like surfaces from small rule/spec blocks,
 * retains authorship, anchors, variants, and annotations, and omits paint,
 * token, vector, and typography payloads. Every mechanical signal is a lead to
 * verify, never proof that a state is owed or missing.
 */
export function buildStateInventory(
  scopes: EvidenceScope[],
  detail: "index" | "full" = "index",
  maxOccurrencesPerString = 2,
) {
  if (!Number.isInteger(maxOccurrencesPerString) || maxOccurrencesPerString < 1) {
    throw new Error("maxOccurrencesPerString must be a positive integer");
  }

  const surfaces = new Map<string, StateSurface>();
  let nodesScanned = 0;
  let truncatedNodes = 0;
  let omittedLoose = 0;
  let omittedExcludedComponent = 0;
  let textOccurrences = 0;

  for (const scope of scopes) {
    nodesScanned += scope.nodes.length;
    truncatedNodes += scope.truncated ?? 0;
    const byId = new Map(scope.nodes.map((node) => [node.id, node]));

    for (const node of scope.nodes) {
      if (!SCREEN_TYPES.has(node.type)) continue;
      if (node.inInstance || node.component?.excluded) continue;
      const path = ancestorsOf(node, byId);
      const firstSurface = path.find((ancestor) => SCREEN_TYPES.has(ancestor.type));
      if (firstSurface?.id !== node.id) continue;
      surfaces.set(node.id, {
        id: node.id,
        name: node.name,
        type: node.type,
        ...(node.box ? { box: node.box } : {}),
        nodes: 0,
        texts: new Map(),
        controls: new Map(),
        annotations: [],
      });
    }

    for (const node of scope.nodes) {
      if (node.looseObject) {
        omittedLoose++;
        continue;
      }
      const path = ancestorsOf(node, byId);
      if (path.some((ancestor) => ancestor.component?.excluded)) {
        omittedExcludedComponent++;
        continue;
      }
      const surfaceNode = path.find((ancestor) => SCREEN_TYPES.has(ancestor.type));
      if (!surfaceNode) continue;
      const surface = surfaces.get(surfaceNode.id);
      if (!surface) continue;
      surface.nodes++;
      const annotations = inheritedAnnotations(path);

      if (node.annotations?.length) {
        surface.annotations.push({
          nodeId: node.id,
          nodeName: node.name,
          labels: unique(node.annotations),
        });
      }

      if (node.type === "INSTANCE" && (CONTROL_RE.test(searchableControl(node)) || node.annotations?.length)) {
        surface.controls.set(node.id, {
          nodeId: node.id,
          nodeName: node.name,
          ...(node.component?.name ? { componentName: node.component.name } : {}),
          ...(node.component?.variant ? { variant: node.component.variant } : {}),
          labels: new Set(variantLabels(node.component?.variant, STATE_VARIANT_LABEL_KEYS)),
          ...(node.box ? { box: node.box } : {}),
          ...(annotations.length ? { annotations } : {}),
        });
      }

      if (!node.text?.trim()) continue;
      textOccurrences++;
      let group = surface.texts.get(node.text);
      if (!group) {
        group = { text: node.text, occurrenceCount: 0, occurrences: [] };
        surface.texts.set(node.text, group);
      }
      group.occurrenceCount++;
      if (group.occurrences.length < maxOccurrencesPerString) {
        group.occurrences.push({
          nodeId: node.id,
          nodeName: node.name,
          ...(node.box ? { box: node.box } : {}),
          source: sourceOf(node),
          ...(annotations.length ? { annotations } : {}),
        });
      }
      const omitted = group.occurrenceCount - group.occurrences.length;
      if (omitted) group.occurrencesOmitted = omitted;

      const nearestControl = [...path]
        .reverse()
        .find((ancestor) => ancestor.type === "INSTANCE" && CONTROL_RE.test(searchableControl(ancestor)));
      if (nearestControl) {
        const control = surface.controls.get(nearestControl.id);
        if (control && node.text.length <= 120) control.labels.add(node.text);
      }
    }
  }

  const rows = [...surfaces.values()];
  const contextEvidence = rows.filter((surface) => {
    const text = [...surface.texts.keys()].join(" ");
    return surface.controls.size === 0 && surface.texts.size <= 8 &&
      (CONTEXT_NAME_RE.test(surface.name) || EXPLICIT_RULE_RE.test(text));
  });
  const contextIds = new Set(contextEvidence.map((surface) => surface.id));
  const screens = rows.filter((surface) => !contextIds.has(surface.id));

  const screenIndex = screens.map((screen) => {
    const allTexts = [...screen.texts.values()];
    const first = allTexts.slice(0, 16);
    const seen = new Set(first.map((item) => item.text));
    const highSignal = allTexts
      .filter((item) => !seen.has(item.text) && markersFor(item.text).length > 0)
      .slice(0, 10);
    const controls = [...screen.controls.values()].map(compactControl);
    const markerText = [screen.name, ...allTexts.map((item) => item.text), ...controls.flatMap((control) => [control.nodeName, control.variant ?? "", ...control.labels])].join(" ");
    return {
      id: screen.id,
      name: screen.name,
      familyKey: familyKey(screen.name) || screen.name.toLocaleLowerCase(),
      type: screen.type,
      ...(screen.box ? { box: screen.box } : {}),
      nodeCount: screen.nodes,
      textOccurrences: allTexts.reduce((sum, item) => sum + item.occurrenceCount, 0),
      uniqueTextStrings: allTexts.length,
      controlCount: controls.length,
      annotationCount: screen.annotations.length,
      stateMarkers: markersFor(markerText),
      textPreview: [...first, ...highSignal].map((item) => item.text),
      controlPreview: controls.slice(0, 14),
      annotations: screen.annotations,
    };
  });

  const familyGroups = new Map<string, typeof screenIndex>();
  for (const screen of screenIndex) {
    const group = familyGroups.get(screen.familyKey) ?? [];
    group.push(screen);
    familyGroups.set(screen.familyKey, group);
  }
  const drawnStateFamilyCandidates = [...familyGroups.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([key, members]) => ({
      familyKey: key,
      members: members.map(({ id, name, stateMarkers }) => ({ id, name, stateMarkers })),
    }));

  const candidateScreens = (marker: StateMarker) => screenIndex
    .filter((screen) => screen.stateMarkers.includes(marker))
    .map(({ id, name, stateMarkers, textPreview, controlPreview }) => ({ id, name, stateMarkers, textPreview, controlPreview }));

  return {
    summary: {
      scopes: scopes.length,
      screens: screens.length,
      contextBlocks: contextEvidence.length,
      nodesScanned,
      textOccurrences,
      uniqueTextStrings: rows.reduce((sum, surface) => sum + surface.texts.size, 0),
      controls: rows.reduce((sum, surface) => sum + surface.controls.size, 0),
      annotations: rows.reduce((sum, surface) => sum + surface.annotations.length, 0),
      omittedLoose,
      omittedExcludedComponent,
      truncatedNodes,
      complete: truncatedNodes === 0 && !scopes.some((scope) => scope.depthLimited),
      ...(scopes.some((scope) => scope.depthLimited) ? { depthLimited: true } : {}),
      detail,
    },
    contextEvidence: contextEvidence.map((surface) => ({
      id: surface.id,
      name: surface.name,
      texts: [...surface.texts.values()].map(compactText),
      annotations: surface.annotations,
      requirementLike: REQUIREMENT_RE.test([surface.name, ...surface.texts.keys()].join(" ")),
    })),
    ...(detail === "index"
      ? {
          mechanicalSignals: {
            candidateOnly: true,
            drawnStateFamilyCandidates,
            partialOrFailureStates: [...candidateScreens("partial"), ...candidateScreens("error")]
              .filter((candidate, index, all) => all.findIndex((other) => other.id === candidate.id) === index),
            externalProviderHandoffs: candidateScreens("external-handoff"),
            destructiveConfirmations: candidateScreens("destructive"),
            validationEvidence: candidateScreens("validation"),
            loadingEvidence: candidateScreens("loading"),
          },
          screenIndex,
        }
      : {
          // The caller already holds the index. Do not duplicate screen previews
          // and mechanical signals in the deeper batch: large tool results are
          // spilled to a file that focused reviews are deliberately forbidden
          // to parse with shell tools.
          screens: screens.map((screen) => ({
            id: screen.id,
            name: screen.name,
            familyKey: familyKey(screen.name) || screen.name.toLocaleLowerCase(),
            type: screen.type,
            ...(screen.box ? { box: screen.box } : {}),
            nodes: screen.nodes,
            texts: [...screen.texts.values()].map(compactText),
            controls: [...screen.controls.values()].map(compactControl),
            annotations: screen.annotations,
          })),
        }),
  };
}
