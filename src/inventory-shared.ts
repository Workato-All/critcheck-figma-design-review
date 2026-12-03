// Shared helpers for the four focused-check inventories (copy/flow/state/simplify).
// Each inventory builds a compact, loss-accounted view of a Figma scope for one
// aspect of the review; these are the pieces that don't vary by aspect.

import type { SimplifiedNode } from "./types.js";

/** How a text/occurrence's authorship was classified. */
export type OccurrenceSource = "authored" | "overridden-instance-text" | "component-context";

/** Walk a node's parentId chain via `byId`, root-first (the node itself last). */
export function ancestorsOf(node: SimplifiedNode, byId: Map<string, SimplifiedNode>): SimplifiedNode[] {
  const reversed: SimplifiedNode[] = [];
  const seen = new Set<string>();
  let current: SimplifiedNode | undefined = node;
  while (current && !seen.has(current.id)) {
    reversed.push(current);
    seen.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return reversed.reverse();
}

/** Dedupe a list of strings, trimming whitespace and dropping empties. */
export function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

/** Annotations inherited from a node's ancestor chain (nearest screen down to the node). */
export function inheritedAnnotations(path: SimplifiedNode[]): string[] {
  return unique(path.flatMap((ancestor) => ancestor.annotations ?? []));
}

/** Classify whether a node's content is authored, an instance override, or
 *  untouched component context. */
export function sourceOf(node: SimplifiedNode): OccurrenceSource {
  if (!node.inInstance) return "authored";
  return node.overridden ? "overridden-instance-text" : "component-context";
}

/** Parse `key=value` pairs out of a component variant string, keeping only
 *  label-like values (text/label/placeholder keys, plus any `extraLabelKeys`
 *  the caller wants included — e.g. State also treats title/description as
 *  label-like; Simplify does not). */
export function variantLabels(variant: string | undefined, extraLabelKeys?: RegExp): string[] {
  if (!variant) return [];
  const labels: string[] = [];
  for (const match of variant.matchAll(/(?:^|,\s*)([^=,]+)=([^,]*)/g)) {
    const key = match[1]?.trim() ?? "";
    const value = match[2]?.trim() ?? "";
    const isLabelKey = /(?:^|\s)(?:button\s*)?text(?:\b|:)|label(?:\b|:)|placeholder/i.test(key) ||
      (extraLabelKeys ? extraLabelKeys.test(key) : false);
    if (!isLabelKey) continue;
    if (!value || /^(?:true|false|none|default)$/i.test(value)) continue;
    labels.push(value);
  }
  return unique(labels);
}
