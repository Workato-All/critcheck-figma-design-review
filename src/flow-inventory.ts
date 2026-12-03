import type { EvidenceScope, FigmaBox, SimplifiedNode } from "./types.js";
import { ancestorsOf, inheritedAnnotations, sourceOf, unique, type OccurrenceSource } from "./inventory-shared.js";

/** Case-insensitive whole-word containment, without building a RegExp from
 *  `needle`. The action text comes from a Figma layer, so interpolating it into
 *  a pattern would let design content define the regex (and stall on a bad one). */
function containsWord(haystack: string, needle: string): boolean {
  if (!needle) return false;
  const hay = haystack.toLocaleLowerCase("en-US");
  const word = needle.toLocaleLowerCase("en-US");
  const isWordChar = (character: string | undefined): boolean =>
    character !== undefined && /[A-Za-z0-9_]/.test(character);
  for (let from = 0; from <= hay.length - word.length; ) {
    const at = hay.indexOf(word, from);
    if (at < 0) return false;
    if (!isWordChar(hay[at - 1]) && !isWordChar(hay[at + word.length])) return true;
    from = at + 1;
  }
  return false;
}


const SCREEN_TYPES = new Set(["FRAME", "COMPONENT", "COMPONENT_SET"]);
const CONTROL_RE = /\b(button|link|input|field|select|checkbox|radio|toggle|switch|tab|menu|modal|dialog|drawer|toast|banner|empty|error|dropdown|combobox|pagination|stepper|search)\b/i;
const HIGH_SIGNAL_TEXT_RE = /\b(error|empty|no |can't|cannot|disabled|enable|activate|remove|delete|create|select|continue|save|cancel|location|source|method|cache|timeout|install|connection)\b/i;
const CONSEQUENCE_SENSITIVE_RE = /\b(remove|delete|discard|deactivate|revoke|disconnect|archive)\b/i;
const EMPTY_STATE_RE = /\b(?:we\s+(?:didn[’']?t|did not)\s+find|nothing\s+(?:was\s+)?(?:found|available|here)|no\s+(?:results?|items?|assets?|tools?|records?|data|connections?|projects?|files?|matches?)\b)/i;
const RECOVERY_INSTRUCTION_RE = /\b(?:create|add|connect|configure|set\s*up|choose|select|upload|invite|enable|activate|fix|retry|try again|go to|visit)\b/i;
const DISABLED_CONTROL_RE = /\b(?:state\s*:?\s*=\s*disabled|disabled|inactive)\b/i;
const CONFIRMATION_CONTROL_RE = /confirmation|confirm|dialog|modal/i;
const ENABLED_ACTION_STATE_RE = /\bstate\s*:?\s*=\s*(?:rest|enabled|active|default)\b/i;
const BLOCKED_ACTION_RE = /\b(?:can(?:not|['’]t)|unable\s+to|won['’]t|will\s+not)\s+(?:currently\s+)?(activate|save|submit|create|publish|delete|remove|connect|continue|complete)\b/i;
const REDACTION_TERMINAL_RE = /\b(?:(?:conversation\s+)?content|messages?|history|data)\s+(?:(?:was|were|has\s+been)\s+)?(?:removed|purged|redacted|deleted)\b/i;
const NAVIGATION_CHROME_RE = /\b(?:breadcrumb|app\s*bar|top\s*bar|page\s*header|navigation|nav)\b/i;

interface FlowOccurrence {
  nodeId: string;
  nodeName: string;
  box?: FigmaBox;
  source: OccurrenceSource;
  annotations?: string[];
}

interface FlowTextGroup {
  text: string;
  occurrenceCount: number;
  occurrences: FlowOccurrence[];
  occurrencesOmitted?: number;
}

interface FlowControl {
  nodeId: string;
  nodeName: string;
  componentName?: string;
  variant?: string;
  box?: FigmaBox;
  annotations?: string[];
}

interface FlowAnnotation {
  nodeId: string;
  nodeName: string;
  labels: string[];
}

interface ScreenAccumulator {
  id: string;
  name: string;
  type: string;
  box?: FigmaBox;
  nodes: number;
  texts: Map<string, FlowTextGroup>;
  controls: FlowControl[];
  annotations: FlowAnnotation[];
}

function compactControl(control: FlowControl) {
  return {
    nodeId: control.nodeId,
    nodeName: control.nodeName,
    ...(control.componentName ? { componentName: control.componentName } : {}),
    ...(control.variant ? { variant: control.variant } : {}),
    ...(control.annotations?.length ? { annotations: control.annotations } : {}),
  };
}

function componentPropertyValue(variant: string | undefined, property: RegExp): string | undefined {
  if (!variant) return undefined;
  for (const match of variant.matchAll(/(?:^|,\s*)([^=,]+)=([^,]*)/g)) {
    const key = match[1]?.trim() ?? "";
    const value = match[2]?.trim() ?? "";
    if (property.test(key) && value) return value;
  }
  return undefined;
}

function compactSignalControl(control: FlowControl) {
  const label = componentPropertyValue(control.variant, /(?:^|\s)(?:button\s*)?text(?:\b|:)|label(?:\b|:)/i);
  return {
    nodeId: control.nodeId,
    nodeName: control.nodeName,
    ...(label ? { label } : {}),
    ...(control.componentName ? { componentName: control.componentName } : {}),
    ...(control.variant ? { variant: control.variant } : {}),
  };
}

function normalizedActionTitle(value: string): string {
  return value
    .toLocaleLowerCase()
    .replace(/\b(?:this|the|selected)\b/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim();
}

/**
 * Build a compact, loss-accounted evidence index for Flow & hierarchy.
 *
 * Unlike the general design payload, this intentionally omits paints, tokens,
 * typography, vectors, and component internals that cannot establish a Flow
 * finding. It keeps every screen, every visible string, every annotation, and
 * interaction-like component state. `detail:"index"` scans everything but
 * returns bounded previews; callers can then request all chosen frame scopes in
 * one cached `detail:"full"` call without another Figma network read.
 */
export function buildFlowInventory(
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
  const actionStateContradictionCandidates: Array<{
    screenId: string;
    screenName: string;
    anchorNodeId: string;
    anchorNodeName: string;
    action: string;
    blockingTexts: Array<{ nodeId: string; text: string }>;
    enabledActionControls: ReturnType<typeof compactSignalControl>[];
    recoveryTexts: Array<{ nodeId: string; text: string }>;
  }> = [];
  const redactionChromeCandidates: Array<{
    screenId: string;
    screenName: string;
    terminalMarkers: Array<{ nodeId: string; nodeName: string; text: string }>;
    chromeTexts: Array<{
      nodeId: string;
      nodeName: string;
      text: string;
      chromeContext: string[];
    }>;
  }> = [];

  for (const scope of scopes) {
    nodesScanned += scope.nodes.length;
    truncatedNodes += scope.truncated ?? 0;
    const byId = new Map(scope.nodes.map((node) => [node.id, node]));

    // Create screen rows even for an empty screen.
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
        controls: [],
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

      if (node.text?.trim()) {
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
      }

      if (node.type === "INSTANCE") {
        const searchable = [node.name, node.component?.name, node.component?.variant]
          .filter(Boolean)
          .join(" ");
        if (CONTROL_RE.test(searchable) || node.annotations?.length) {
          screen.controls.push({
            nodeId: node.id,
            nodeName: node.name,
            ...(node.component?.name ? { componentName: node.component.name } : {}),
            ...(node.component?.variant ? { variant: node.component.variant } : {}),
            ...(node.box ? { box: node.box } : {}),
            ...(annotations.length ? { annotations } : {}),
          });
        }
      }
    }

    // Explicit "cannot <action>" copy plus a rendered rest/enabled control for
    // the same action is a high-signal internal contradiction. Keep the common
    // instance ancestor as the stable annotation anchor and preserve recovery copy so the
    // reviewer does not confuse the contradiction with a missing-recovery bug.
    const eligible = scope.nodes.filter((node) => {
      if (node.looseObject) return false;
      const path = ancestorsOf(node, byId);
      return !path.some((ancestor) => ancestor.component?.excluded);
    });

    // A terminal redaction state can still leak the removed subject through
    // persistent navigation chrome. Surface the complete text pair as a
    // candidate rather than trying to decide which breadcrumb segments are
    // identifiers in code; the reviewer must verify the rendered screenshot.
    for (const screenNode of eligible.filter((node) => SCREEN_TYPES.has(node.type))) {
      const path = ancestorsOf(screenNode, byId);
      const firstScreen = path.find((ancestor) => SCREEN_TYPES.has(ancestor.type));
      if (firstScreen?.id !== screenNode.id) continue;
      const members = eligible.filter((node) =>
        ancestorsOf(node, byId).some((ancestor) => ancestor.id === screenNode.id),
      );
      const terminalMarkers = members
        .filter((node) => node.text?.trim() && REDACTION_TERMINAL_RE.test(node.text))
        .map((node) => ({ nodeId: node.id, nodeName: node.name, text: node.text! }));
      if (!terminalMarkers.length) continue;
      const distinctMarkerTexts = new Set(
        terminalMarkers.map((item) => item.text.trim().toLocaleLowerCase("en-US")),
      );
      // Four or more identical masks normally describe repeated table/list
      // rows, not one terminal detail state. They do not make the surrounding
      // global navigation a leak candidate.
      if (terminalMarkers.length > 3 && distinctMarkerTexts.size === 1) continue;
      const chromeTexts = members.flatMap((node) => {
        if (!node.text?.trim()) return [];
        const chromeContext = ancestorsOf(node, byId)
          .filter((ancestor) => NAVIGATION_CHROME_RE.test([
            ancestor.name,
            ancestor.component?.name,
          ].filter(Boolean).join(" ")))
          .map((ancestor) => ancestor.component?.name ?? ancestor.name);
        return chromeContext.length
          ? [{
              nodeId: node.id,
              nodeName: node.name,
              text: node.text,
              chromeContext: unique(chromeContext),
            }]
          : [];
      });
      const markerTexts = new Set(terminalMarkers.map((item) => item.text.trim().toLocaleLowerCase("en-US")));
      if (!chromeTexts.some((item) => !markerTexts.has(item.text.trim().toLocaleLowerCase("en-US")))) continue;
      redactionChromeCandidates.push({
        screenId: screenNode.id,
        screenName: screenNode.name,
        terminalMarkers: terminalMarkers.slice(0, 12),
        chromeTexts: chromeTexts.slice(0, 20),
      });
    }

    const blockers = eligible.flatMap((node) => {
      if (!node.text?.trim()) return [];
      const match = node.text.match(BLOCKED_ACTION_RE);
      return match ? [{ node, action: match[1].toLocaleLowerCase("en-US") }] : [];
    });
    for (const blocker of blockers) {
      const blockerPath = ancestorsOf(blocker.node, byId);
      const screenNode = blockerPath.find((ancestor) => SCREEN_TYPES.has(ancestor.type));
      if (!screenNode) continue;
      const controls = eligible.filter((node) => {
        if (node.type !== "INSTANCE") return false;
        const path = ancestorsOf(node, byId);
        if (!path.some((ancestor) => ancestor.id === screenNode.id)) return false;
        const searchable = [node.name, node.component?.name, node.component?.variant]
          .filter(Boolean)
          .join(" ");
        return containsWord(searchable, blocker.action) &&
          ENABLED_ACTION_STATE_RE.test(searchable) &&
          !DISABLED_CONTROL_RE.test(searchable);
      });
      for (const control of controls) {
        const controlPath = ancestorsOf(control, byId);
        let shared: SimplifiedNode | undefined;
        for (let i = 0; i < Math.min(blockerPath.length, controlPath.length); i++) {
          if (blockerPath[i].id !== controlPath[i].id) break;
          if (blockerPath[i].type === "INSTANCE") shared = blockerPath[i];
        }
        if (!shared) continue;
        const key = `${screenNode.id}:${shared.id}:${blocker.action}`;
        let candidate = actionStateContradictionCandidates.find((item) =>
          `${item.screenId}:${item.anchorNodeId}:${item.action}` === key
        );
        if (!candidate) {
          const recoveryTexts = eligible
            .filter((node) => node.id !== blocker.node.id && node.text?.trim() &&
              ancestorsOf(node, byId).some((ancestor) => ancestor.id === shared!.id) &&
              !BLOCKED_ACTION_RE.test(node.text!) &&
              RECOVERY_INSTRUCTION_RE.test(node.text!))
            .slice(0, 8)
            .map((node) => ({ nodeId: node.id, text: node.text! }));
          candidate = {
            screenId: screenNode.id,
            screenName: screenNode.name,
            anchorNodeId: shared.id,
            anchorNodeName: shared.name,
            action: blocker.action,
            blockingTexts: [],
            enabledActionControls: [],
            recoveryTexts,
          };
          actionStateContradictionCandidates.push(candidate);
        }
        if (!candidate.blockingTexts.some((item) => item.nodeId === blocker.node.id)) {
          candidate.blockingTexts.push({ nodeId: blocker.node.id, text: blocker.node.text! });
        }
        if (!candidate.enabledActionControls.some((item) => item.nodeId === control.id)) {
          candidate.enabledActionControls.push(compactSignalControl({
            nodeId: control.id,
            nodeName: control.name,
            ...(control.component?.name ? { componentName: control.component.name } : {}),
            ...(control.component?.variant ? { variant: control.component.variant } : {}),
          }));
        }
      }
    }
  }

  const rows = [...screens.values()];
  const blockedRecoveryCandidates = rows
    .map((screen) => {
      const allTexts = [...screen.texts.keys()];
      const emptyStateTexts = allTexts.filter((text) => EMPTY_STATE_RE.test(text));
      const recoveryInstructionTexts = allTexts.filter((text) => RECOVERY_INSTRUCTION_RE.test(text));
      const disabledControls = screen.controls.filter((control) =>
        DISABLED_CONTROL_RE.test([control.nodeName, control.componentName, control.variant].filter(Boolean).join(" ")),
      );
      if (!emptyStateTexts.length || !recoveryInstructionTexts.length || !disabledControls.length) return null;
      return {
        screenId: screen.id,
        screenName: screen.name,
        emptyStateTexts: emptyStateTexts.slice(0, 8),
        recoveryInstructionTexts: recoveryInstructionTexts.slice(0, 12),
        disabledControls: disabledControls.slice(0, 8).map(compactSignalControl),
        // These are alternatives to verify, not proof that recovery exists.
        otherActionControls: screen.controls
          .filter((control) => !disabledControls.includes(control))
          .slice(0, 12)
          .map(compactSignalControl),
      };
    })
    .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);

  const destructiveVariants = rows.flatMap((screen) =>
    screen.controls
      .filter((control) => {
        const searchable = [control.nodeName, control.componentName, control.variant].filter(Boolean).join(" ");
        return CONFIRMATION_CONTROL_RE.test(searchable) && CONSEQUENCE_SENSITIVE_RE.test(searchable);
      })
      .map((control) => {
        const title = componentPropertyValue(control.variant, /(?:^|\s)title(?:\b|:)/i);
        const description = componentPropertyValue(control.variant, /(?:^|\s)description(?:\b|:)/i);
        return title && description
          ? {
              screenId: screen.id,
              screenName: screen.name,
              actionTitle: title,
              actionKey: normalizedActionTitle(title),
              nodeId: control.nodeId,
              nodeName: control.nodeName,
              description,
            }
          : null;
      })
      .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null),
  );
  const destructiveVariantGroups = new Map<string, typeof destructiveVariants>();
  for (const variant of destructiveVariants) {
    const key = `${variant.screenId}:${variant.actionKey}`;
    const group = destructiveVariantGroups.get(key) ?? [];
    group.push(variant);
    destructiveVariantGroups.set(key, group);
  }
  const differingDestructiveConfirmationVariants = [...destructiveVariantGroups.values()]
    .filter((variants) => variants.length > 1 && new Set(variants.map((variant) => variant.description)).size > 1)
    .map((variants) => ({
      screenId: variants[0].screenId,
      screenName: variants[0].screenName,
      actionTitle: variants[0].actionTitle,
      variants: variants.map(({ nodeId, nodeName, description }) => ({ nodeId, nodeName, description })),
    }));

  const consequenceSensitiveConfirmations = rows
    .filter((screen) => [...screen.texts.keys()].some((text) => CONSEQUENCE_SENSITIVE_RE.test(text)))
    .map((screen) => ({
      screenId: screen.id,
      screenName: screen.name,
      triggerTexts: [...screen.texts.keys()].filter((text) => CONSEQUENCE_SENSITIVE_RE.test(text)),
      // Consequence language often sits in the body rather than the destructive
      // button itself. Preserve a bounded whole-dialog context for comparison.
      contextTexts: [...screen.texts.keys()].slice(0, 40),
    }));
  const screenIndex = rows.map((screen) => {
    const allTexts = [...screen.texts.values()];
    const first = allTexts.slice(0, 16);
    const seen = new Set(first.map((item) => item.text));
    const highSignal = allTexts
      .filter((item) => !seen.has(item.text) && HIGH_SIGNAL_TEXT_RE.test(item.text))
      .slice(0, 8);
    return {
      id: screen.id,
      name: screen.name,
      type: screen.type,
      ...(screen.box ? { box: screen.box } : {}),
      nodeCount: screen.nodes,
      textOccurrences: allTexts.reduce((sum, item) => sum + item.occurrenceCount, 0),
      uniqueTextStrings: allTexts.length,
      controlCount: screen.controls.length,
      annotationCount: screen.annotations.length,
      textPreview: [...first, ...highSignal].map((item) => item.text),
      controlPreview: screen.controls.slice(0, 12).map(compactControl),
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
      controls: rows.reduce((sum, screen) => sum + screen.controls.length, 0),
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
      actionStateContradictionCandidates,
      redactionChromeCandidates,
      blockedRecoveryCandidates,
      differingDestructiveConfirmationVariants,
      consequenceSensitiveConfirmations,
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
            controls: screen.controls,
            annotations: screen.annotations,
          })),
        }
      : {}),
  };
}
