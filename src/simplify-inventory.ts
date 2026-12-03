import type { EvidenceScope, FigmaBox, SimplifiedNode } from "./types.js";
import { ancestorsOf, inheritedAnnotations, sourceOf, unique, variantLabels, type OccurrenceSource } from "./inventory-shared.js";

const SCREEN_TYPES = new Set(["FRAME", "COMPONENT", "COMPONENT_SET"]);
const CONTROL_RE = /\b(button|link|cta|action|input|field|select|checkbox|radio|toggle|switch|dropdown|combobox|search|stepper|menu|overflow)\b/i;
const ACTION_RE = /\b(button|link|cta|action|menu|overflow)\b/i;
const INPUT_RE = /\b(input|field|select|checkbox|radio|toggle|switch|dropdown|combobox|search|textarea)\b/i;
const STEP_RE = /\b(step|wizard|configure|setup|set up|create|connect)\b/i;
const ADVANCED_RE = /\b(advanced|optional|more options|additional settings)\b/i;
const HIGH_SIGNAL_TEXT_RE = /\b(advanced|optional|next|back|continue|save|create|add|remove|delete|reconnect|switch|connection|select|choose|search|learn more|stop)\b/i;
// A visible generation affordance is flow evidence: the current screen may be
// the pre-action state of a value, not a request to author that value manually.
// Keep this deliberately narrow and candidate-only; "write" or "create" alone
// are too ambiguous to establish generated content.
const GENERATED_VALUE_ACTION_RE = /\b(?:generate|regenerate|auto[- ]?generate|suggest|draft with ai|generate with ai|use ai)\b/i;
const GENERATED_VALUE_TARGET_RE = /\b(?:description|summary|title|name|copy|content|text|message|draft|release notes|answer|response)\b/i;
const GENERATED_VALUE_FIELD_CONTROL_RE = /\b(?:input|field|textarea|text[- ]?box|editor|composer)\b/i;
const GENERATED_VALUE_TARGET_CONTAINER_RE = /\b(?:recipe|card)\b/i;

type ControlKind = "action" | "input" | "other";

interface SimplifyOccurrence {
  nodeId: string;
  nodeName: string;
  box?: FigmaBox;
  source: OccurrenceSource;
  annotations?: string[];
}

interface SimplifyTextGroup {
  text: string;
  occurrenceCount: number;
  occurrences: SimplifyOccurrence[];
  occurrencesOmitted?: number;
}

interface SimplifyControl {
  nodeId: string;
  nodeName: string;
  kind: ControlKind;
  componentName?: string;
  variant?: string;
  labels: Set<string>;
  box?: FigmaBox;
  annotations?: string[];
}

interface SimplifyAnnotation {
  nodeId: string;
  nodeName: string;
  labels: string[];
}

interface SimplifyFieldContext {
  nodeId: string;
  nodeName: string;
  box?: FigmaBox;
  annotations?: string[];
}

interface ScreenAccumulator {
  id: string;
  name: string;
  type: string;
  box?: FigmaBox;
  nodes: number;
  texts: Map<string, SimplifyTextGroup>;
  controls: Map<string, SimplifyControl>;
  fields: Map<string, SimplifyFieldContext>;
  annotations: SimplifyAnnotation[];
}

function searchableControl(node: SimplifiedNode): string {
  return [node.name, node.component?.name, node.component?.variant].filter(Boolean).join(" ");
}

function isGeneratedValueField(node: SimplifiedNode): boolean {
  if (node.type === "TEXT") return false;
  const searchable = searchableControl(node);
  return GENERATED_VALUE_FIELD_CONTROL_RE.test(searchable) || (
    GENERATED_VALUE_TARGET_CONTAINER_RE.test(searchable) &&
    GENERATED_VALUE_TARGET_RE.test(searchable)
  );
}

function controlKind(node: SimplifiedNode): ControlKind {
  const searchable = searchableControl(node);
  if (INPUT_RE.test(searchable)) return "input";
  if (ACTION_RE.test(searchable)) return "action";
  return "other";
}

function normalizedLabel(value: string): string {
  return value
    .toLocaleLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactControl(control: SimplifyControl) {
  const labels = unique([...control.labels, ...variantLabels(control.variant)])
    .filter((label) => label.length <= 120)
    .slice(0, 8);
  return {
    nodeId: control.nodeId,
    nodeName: control.nodeName,
    kind: control.kind,
    labels,
    ...(control.componentName ? { componentName: control.componentName } : {}),
    ...(control.variant ? { variant: control.variant } : {}),
    ...(control.box ? { box: control.box } : {}),
    ...(control.annotations?.length ? { annotations: control.annotations } : {}),
  };
}

function compactField(field: SimplifyFieldContext) {
  return {
    nodeId: field.nodeId,
    nodeName: field.nodeName,
    ...(field.box ? { box: field.box } : {}),
    ...(field.annotations?.length ? { annotations: field.annotations } : {}),
  };
}

/**
 * Build a compact, loss-accounted evidence index for the focused Simplify mode.
 *
 * The inventory keeps screen structure, visible text, action/input controls,
 * annotations, and stable node anchors while omitting paint, token, vector, and
 * typography payloads. Mechanical signals are candidate-only: the evaluator
 * must visually verify them and apply the necessity/counterfactual guardrails.
 */
export function buildSimplifyInventory(
  scopes: EvidenceScope[],
  detail: "index" | "full" = "index",
  maxOccurrencesPerString = 2,
) {
  if (!Number.isInteger(maxOccurrencesPerString) || maxOccurrencesPerString < 1) {
    throw new Error("maxOccurrencesPerString must be a positive integer");
  }

  const screens = new Map<string, ScreenAccumulator>();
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
      const path = ancestorsOf(node, byId);
      const firstScreen = path.find((ancestor) => SCREEN_TYPES.has(ancestor.type));
      if (firstScreen?.id !== node.id) continue;
      screens.set(node.id, {
        id: node.id,
        name: node.name,
        type: node.type,
        ...(node.box ? { box: node.box } : {}),
        nodes: 0,
        texts: new Map(),
        controls: new Map(),
        fields: new Map(),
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
      const screenNode = path.find((ancestor) => SCREEN_TYPES.has(ancestor.type));
      if (!screenNode) continue;
      const screen = screens.get(screenNode.id);
      if (!screen) continue;
      screen.nodes++;
      const annotations = inheritedAnnotations(path);

      if (node.annotations?.length) {
        screen.annotations.push({
          nodeId: node.id,
          nodeName: node.name,
          labels: unique(node.annotations),
        });
      }

      const searchable = searchableControl(node);
      if (isGeneratedValueField(node)) {
        screen.fields.set(node.id, {
          nodeId: node.id,
          nodeName: node.name,
          ...(node.box ? { box: node.box } : {}),
          ...(annotations.length ? { annotations } : {}),
        });
      }

      if (node.type === "INSTANCE" && (CONTROL_RE.test(searchable) || node.annotations?.length)) {
        screen.controls.set(node.id, {
          nodeId: node.id,
          nodeName: node.name,
          kind: controlKind(node),
          ...(node.component?.name ? { componentName: node.component.name } : {}),
          ...(node.component?.variant ? { variant: node.component.variant } : {}),
          labels: new Set(variantLabels(node.component?.variant)),
          ...(node.box ? { box: node.box } : {}),
          ...(annotations.length ? { annotations } : {}),
        });
      }

      if (!node.text?.trim()) continue;
      textOccurrences++;
      let group = screen.texts.get(node.text);
      if (!group) {
        group = { text: node.text, occurrenceCount: 0, occurrences: [] };
        screen.texts.set(node.text, group);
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
        const control = screen.controls.get(nearestControl.id);
        if (control && node.text.length <= 120) control.labels.add(node.text);
      }
    }
  }

  const rows = [...screens.values()];
  const controlsByScreen = new Map(
    rows.map((screen) => [screen.id, [...screen.controls.values()].map(compactControl)]),
  );

  const duplicateActionLabelsWithinScreen = rows.flatMap((screen) => {
    const groups = new Map<string, Array<ReturnType<typeof compactControl> & { label: string }>>();
    for (const control of controlsByScreen.get(screen.id) ?? []) {
      if (control.kind !== "action") continue;
      for (const label of control.labels) {
        const key = normalizedLabel(label);
        if (!key || key.length < 3) continue;
        const group = groups.get(key) ?? [];
        group.push({ ...control, label });
        groups.set(key, group);
      }
    }
    return [...groups.entries()]
      .filter(([, occurrences]) => new Set(occurrences.map((item) => item.nodeId)).size > 1)
      .map(([labelKey, occurrences]) => ({
        screenId: screen.id,
        screenName: screen.name,
        label: occurrences[0].label,
        labelKey,
        occurrences: occurrences.map(({ nodeId, nodeName, componentName, variant, label }) => ({
          nodeId,
          nodeName,
          label,
          ...(componentName ? { componentName } : {}),
          ...(variant ? { variant } : {}),
        })),
      }));
  });

  const actionAcrossScreens = new Map<string, Array<{ screenId: string; screenName: string; label: string; nodeIds: string[] }>>();
  for (const screen of rows) {
    const perLabel = new Map<string, { label: string; nodeIds: string[] }>();
    for (const control of controlsByScreen.get(screen.id) ?? []) {
      if (control.kind !== "action") continue;
      for (const label of control.labels) {
        const key = normalizedLabel(label);
        if (!key || key.length < 3) continue;
        const current = perLabel.get(key) ?? { label, nodeIds: [] };
        current.nodeIds.push(control.nodeId);
        perLabel.set(key, current);
      }
    }
    for (const [key, occurrence] of perLabel) {
      const group = actionAcrossScreens.get(key) ?? [];
      group.push({ screenId: screen.id, screenName: screen.name, ...occurrence });
      actionAcrossScreens.set(key, group);
    }
  }
  const repeatedActionLabelsAcrossScreens = [...actionAcrossScreens.entries()]
    .filter(([, occurrences]) => occurrences.length > 1)
    .map(([labelKey, occurrences]) => ({ labelKey, label: occurrences[0].label, screens: occurrences }));

  const inputAcrossScreens = new Map<string, Array<{ screenId: string; screenName: string; nodeId: string; label: string }>>();
  for (const screen of rows) {
    for (const control of controlsByScreen.get(screen.id) ?? []) {
      if (control.kind !== "input") continue;
      for (const label of control.labels) {
        const key = normalizedLabel(label);
        if (!key || key.length < 2) continue;
        const group = inputAcrossScreens.get(key) ?? [];
        group.push({ screenId: screen.id, screenName: screen.name, nodeId: control.nodeId, label });
        inputAcrossScreens.set(key, group);
      }
    }
  }
  const repeatedInputLabelsAcrossScreens = [...inputAcrossScreens.entries()]
    .filter(([, occurrences]) => new Set(occurrences.map((item) => item.screenId)).size > 1)
    .map(([labelKey, occurrences]) => ({ labelKey, label: occurrences[0].label, occurrences }));

  const singleFieldStepCandidates = rows.flatMap((screen) => {
    const controls = controlsByScreen.get(screen.id) ?? [];
    const inputs = controls.filter((control) => control.kind === "input");
    const context = [screen.name, ...screen.texts.keys()].join(" ");
    if (inputs.length !== 1 || !STEP_RE.test(context)) return [];
    return [{
      screenId: screen.id,
      screenName: screen.name,
      input: inputs[0],
      contextTexts: [...screen.texts.keys()].filter((text) => STEP_RE.test(text)).slice(0, 12),
    }];
  });

  const visibleAdvancedCandidates = rows.flatMap((screen) => {
    const matches = [...screen.texts.values()].filter((group) => ADVANCED_RE.test(group.text));
    return matches.length ? [{ screenId: screen.id, screenName: screen.name, texts: matches }] : [];
  });

  // Preserve the relationship between an explicit generation action and the
  // value/field it may populate. Without this, a pre-generation screen is easy
  // to misread as a final state that forces manual authoring. This is evidence
  // for visual verification, not proof that the action works or runs on load.
  const actionDrivenStateCandidates = rows.flatMap((screen) => {
    const generationActions = (controlsByScreen.get(screen.id) ?? []).filter((control) =>
      control.kind === "action" && GENERATED_VALUE_ACTION_RE.test([
        control.nodeName,
        control.componentName,
        control.variant,
        ...control.labels,
      ].filter(Boolean).join(" ")),
    );
    if (!generationActions.length) return [];
    const fields = [...screen.fields.values()].map(compactField).slice(0, 12);
    const targetTexts = [...screen.texts.values()]
      .filter((group) => GENERATED_VALUE_TARGET_RE.test(group.text))
      .slice(0, 12)
      .map((group) => ({
        text: group.text,
        occurrences: group.occurrences.slice(0, 2).map(({ nodeId, nodeName, box, annotations }) => ({
          nodeId,
          nodeName,
          ...(box ? { box } : {}),
          ...(annotations?.length ? { annotations } : {}),
        })),
      }));
    if (!fields.length && !targetTexts.length) return [];
    return generationActions.map((action) => ({
      screenId: screen.id,
      screenName: screen.name,
      action,
      targetFields: fields,
      targetTexts,
      interpretation: "visible user-triggered generation may populate the target value after this state",
      candidateOnly: true,
    }));
  });

  const screenIndex = rows.map((screen) => {
    const allTexts = [...screen.texts.values()];
    const first = allTexts.slice(0, 16);
    const seen = new Set(first.map((item) => item.text));
    const highSignal = allTexts
      .filter((item) => !seen.has(item.text) && HIGH_SIGNAL_TEXT_RE.test(item.text))
      .slice(0, 10);
    const controls = controlsByScreen.get(screen.id) ?? [];
    return {
      id: screen.id,
      name: screen.name,
      type: screen.type,
      ...(screen.box ? { box: screen.box } : {}),
      nodeCount: screen.nodes,
      textOccurrences: allTexts.reduce((sum, item) => sum + item.occurrenceCount, 0),
      uniqueTextStrings: allTexts.length,
      actionCount: controls.filter((control) => control.kind === "action").length,
      inputCount: controls.filter((control) => control.kind === "input").length,
      otherControlCount: controls.filter((control) => control.kind === "other").length,
      annotationCount: screen.annotations.length,
      textPreview: [...first, ...highSignal].map((item) => item.text),
      controlPreview: controls.slice(0, 16),
      annotations: screen.annotations,
    };
  });

  return {
    summary: {
      scopes: scopes.length,
      screens: rows.length,
      nodesScanned,
      textOccurrences,
      uniqueTextStrings: rows.reduce((sum, screen) => sum + screen.texts.size, 0),
      actions: [...controlsByScreen.values()].flat().filter((control) => control.kind === "action").length,
      inputs: [...controlsByScreen.values()].flat().filter((control) => control.kind === "input").length,
      annotations: rows.reduce((sum, screen) => sum + screen.annotations.length, 0),
      omittedLoose,
      omittedExcludedComponent,
      truncatedNodes,
      complete: truncatedNodes === 0 && !scopes.some((scope) => scope.depthLimited),
      ...(scopes.some((scope) => scope.depthLimited) ? { depthLimited: true } : {}),
      detail,
    },
    mechanicalSignals: {
      candidateOnly: true,
      duplicateActionLabelsWithinScreen,
      repeatedActionLabelsAcrossScreens,
      repeatedInputLabelsAcrossScreens,
      singleFieldStepCandidates,
      visibleAdvancedCandidates,
      actionDrivenStateCandidates,
    },
    screenIndex,
    ...(detail === "full"
      ? {
          screens: rows.map((screen) => ({
            id: screen.id,
            name: screen.name,
            type: screen.type,
            ...(screen.box ? { box: screen.box } : {}),
            nodes: screen.nodes,
            texts: [...screen.texts.values()],
            controls: controlsByScreen.get(screen.id) ?? [],
            fields: [...screen.fields.values()].map(compactField),
            annotations: screen.annotations,
          })),
        }
      : {}),
  };
}
