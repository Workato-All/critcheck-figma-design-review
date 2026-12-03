import type { FigmaBox, FigmaNode, FigmaPaint } from "./types.js";
import { isLooseGroup, RENDERABLE_FRAME_TYPES, VECTOR_TYPES } from "./simplify.js";

/**
 * Diff two versions of a page so a review can be scoped to what the designer
 * actually changed. Nodes are matched by id (Figma node ids are stable across
 * versions); geometry is compared in frame-relative coordinates so dragging a
 * whole frame around the canvas doesn't mark every child as "moved".
 */

/** Comparable snapshot of one node — only the properties a critique cares about. */
interface NodeSnapshot {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  /** Top-level frame ("screen") this node lives on, null for the frame itself / loose canvas children. */
  frameId: string | null;
  frameName: string | null;
  text?: string;
  /** Canonical string of visible fills — solids as hex@alpha, non-solids by type
   * (so a gradient/image swap surfaces as a change). */
  fills?: string;
  /** Canonical JSON of bound variable ids by property — ids are version-stable, no name resolution needed. */
  tokens?: string;
  /** Frame-relative box. Top-level frames store size only (canvas position is not a design change). */
  box?: { x: number; y: number; w: number; h: number };
  componentId?: string;
  variant?: string;
  visible: boolean;
  /** Loose canvas object (working note / grouped notes) — never review scope. */
  loose?: boolean;
  /** Layer opacity (only when < 1). */
  opacity?: number;
  /** Canonical corner radius ("8" or per-corner "8/8/0/0"), only when non-zero. */
  radius?: string;
  /** Canonical visible strokes: hex@weight per paint. */
  strokes?: string;
  /** Canonical visible effects: type@radius(@hex). */
  effects?: string;
  /** Canonical typography for TEXT: family@size@weight. */
  font?: string;
}

const round = (v: number) => Math.round(v * 10) / 10;
/** Sub-pixel jitter between versions isn't a design change. */
const BOX_TOLERANCE = 0.5;

function toHex(c: { r: number; g: number; b: number }): string {
  const h = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

function canonicalFills(fills?: FigmaPaint[]): string | undefined {
  const parts = (fills ?? [])
    .filter((p) => p.visible !== false && p.type)
    .map((p) =>
      p.type === "SOLID" && p.color
        ? `${toHex(p.color)}@${round((p.opacity ?? 1) * (p.color.a ?? 1))}`
        : p.type, // gradient/image swaps are changes too — compare by paint type
    );
  return parts.length ? parts.join(",") : undefined;
}

function canonicalRadius(node: FigmaNode): string | undefined {
  const per = node.rectangleCornerRadii;
  if (per && per.some((r) => r > 0)) return per.map(round).join("/");
  if (node.cornerRadius && node.cornerRadius > 0) return String(round(node.cornerRadius));
  return undefined;
}

function canonicalStrokes(node: FigmaNode): string | undefined {
  const visible = (node.strokes ?? []).filter((p) => p.visible !== false && p.color);
  if (!visible.length) return undefined;
  const w = round(node.strokeWeight ?? 1);
  return visible.map((p) => `${toHex(p.color!)}@${w}`).join(",");
}

function canonicalEffects(node: FigmaNode): string | undefined {
  const visible = (node.effects ?? []).filter((e) => e.visible !== false && e.type);
  if (!visible.length) return undefined;
  return visible
    .map((e) => `${e.type}@${round(e.radius ?? 0)}${e.color ? `@${toHex(e.color)}` : ""}`)
    .join(",");
}

function canonicalFont(node: FigmaNode): string | undefined {
  if (node.type !== "TEXT" || !node.style) return undefined;
  const s = node.style;
  if (!s.fontSize && !s.fontFamily && !s.fontWeight) return undefined;
  return `${s.fontFamily ?? "?"}@${s.fontSize ?? "?"}@${s.fontWeight ?? "?"}`;
}

function canonicalTokens(bv?: Record<string, unknown>): string | undefined {
  if (!bv) return undefined;
  const entries: string[] = [];
  for (const [prop, val] of Object.entries(bv).sort(([a], [b]) => a.localeCompare(b))) {
    const alias = Array.isArray(val) ? val[0] : val;
    const id = (alias as { id?: string } | undefined)?.id;
    if (id) entries.push(`${prop}=${id}`);
  }
  return entries.length ? entries.join(",") : undefined;
}

function relBox(box: FigmaBox | null | undefined, origin: { x: number; y: number } | null) {
  if (!box) return undefined;
  return {
    x: round(box.x - (origin?.x ?? 0)),
    y: round(box.y - (origin?.y ?? 0)),
    w: round(box.width),
    h: round(box.height),
  };
}

/** Walk a page canvas into an id → snapshot map. Hidden nodes are kept (visibility flips are changes).
 * Sections are transparent grouping, not frames: a section reachable from the canvas through only
 * sections is snapshotted with frameId:null (so renames still surface) and its children are treated
 * as top-level — the frame unit is the first non-SECTION renderable node, and geometry stays
 * frame-relative to it (moving a frame within a section is not a change, same as on the canvas). */
export function snapshotPage(canvas: FigmaNode): Map<string, NodeSnapshot> {
  const out = new Map<string, NodeSnapshot>();
  const walk = (
    node: FigmaNode,
    parentId: string | null,
    frame: { id: string; name: string; origin: { x: number; y: number } } | null,
    atTop: boolean,
    inLoose: boolean,
  ) => {
    const isTransparentSection = node.type === "SECTION" && atTop;
    // A canvas-level node that isn't a real frame (stray text/shape, or a GROUP
    // of working notes) is loose — same rule as the read layer. Loose subtrees
    // are snapshotted (so nothing silently vanishes) but never join the frame
    // rollup or review scope.
    const isRealFrame =
      RENDERABLE_FRAME_TYPES.has(node.type) &&
      node.type !== "SECTION" &&
      !(node.type === "GROUP" && isLooseGroup(node));
    const isLoose = inLoose || (atTop && !isTransparentSection && !isRealFrame);
    const isTopFrame = atTop && !isTransparentSection && !isLoose;
    const nodeFrame = isTransparentSection
      ? null
      : isTopFrame && node.absoluteBoundingBox
        ? { id: node.id, name: node.name, origin: { x: node.absoluteBoundingBox.x, y: node.absoluteBoundingBox.y } }
        : frame;

    const box =
      isTopFrame || isTransparentSection
        ? node.absoluteBoundingBox
          ? { x: 0, y: 0, w: round(node.absoluteBoundingBox.width), h: round(node.absoluteBoundingBox.height) }
          : undefined
        : relBox(node.absoluteBoundingBox, nodeFrame?.origin ?? null);

    const snap: NodeSnapshot = {
      id: node.id,
      name: node.name,
      type: node.type,
      parentId,
      frameId: isTopFrame ? node.id : nodeFrame?.id ?? null,
      frameName: isTopFrame ? node.name : nodeFrame?.name ?? null,
      visible: node.visible !== false,
    };
    if (node.characters) snap.text = node.characters;
    const fills = canonicalFills(node.fills);
    if (fills) snap.fills = fills;
    const tokens = canonicalTokens(node.boundVariables as Record<string, unknown> | undefined);
    if (tokens) snap.tokens = tokens;
    if (box) snap.box = box;
    if (node.componentId) snap.componentId = node.componentId;
    if (node.componentProperties) {
      snap.variant = Object.entries(node.componentProperties)
        .map(([k, v]) => `${k}=${String(v.value)}`)
        .join(", ");
    }
    if (isLoose) snap.loose = true;
    if (node.opacity !== undefined && node.opacity < 1) snap.opacity = round(node.opacity);
    const radius = canonicalRadius(node);
    if (radius) snap.radius = radius;
    const strokes = canonicalStrokes(node);
    if (strokes) snap.strokes = strokes;
    const effects = canonicalEffects(node);
    if (effects) snap.effects = effects;
    const font = canonicalFont(node);
    if (font) snap.font = font;
    out.set(node.id, snap);

    // Same collapse as the read path: vector subtrees are path noise, not critique surface.
    if (VECTOR_TYPES.has(node.type)) return;
    for (const child of node.children ?? [])
      walk(child, node.id, nodeFrame, isTransparentSection, isLoose);
  };
  for (const child of canvas.children ?? []) walk(child, canvas.id, null, true, false);
  return out;
}

const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);

export interface NodeChangeEntry {
  id: string;
  name: string;
  type: string;
  frameId: string | null;
  frameName: string | null;
  text?: string;
  /** The node is hidden (in both versions, for modifications) — do NOT annotate it. */
  hidden?: boolean;
  /** Loose canvas object (working note) — not review scope, listed for transparency. */
  loose?: boolean;
  /** For modified nodes: property → { from, to }. */
  changes?: Record<string, { from: unknown; to: unknown }>;
}

export interface FrameChange {
  id: string;
  name: string;
  status: "added" | "removed" | "modified" | "unchanged";
  changedNodes: number;
}

export interface PageDiff {
  frames: FrameChange[];
  added: NodeChangeEntry[];
  removed: NodeChangeEntry[];
  modified: NodeChangeEntry[];
  summary: {
    framesAdded: number;
    framesRemoved: number;
    framesModified: number;
    framesUnchanged: number;
    nodesAdded: number;
    nodesRemoved: number;
    nodesModified: number;
    /** entries flagged hidden — never annotate these */
    hiddenChanges: number;
    /** entries flagged loose (working notes) — not review scope */
    looseChanges: number;
    truncated: number;
  };
}

function boxChanged(a?: NodeSnapshot["box"], b?: NodeSnapshot["box"]): boolean {
  if (!a || !b) return Boolean(a) !== Boolean(b);
  return (
    Math.abs(a.x - b.x) > BOX_TOLERANCE ||
    Math.abs(a.y - b.y) > BOX_TOLERANCE ||
    Math.abs(a.w - b.w) > BOX_TOLERANCE ||
    Math.abs(a.h - b.h) > BOX_TOLERANCE
  );
}

/** Diff a baseline snapshot against the current one. maxChanges caps each list. */
export function diffPages(
  baseline: Map<string, NodeSnapshot>,
  current: Map<string, NodeSnapshot>,
  maxChanges = 300,
): PageDiff {
  const added: NodeChangeEntry[] = [];
  const removed: NodeChangeEntry[] = [];
  const modified: NodeChangeEntry[] = [];
  let truncated = 0;

  const entry = (s: NodeSnapshot): NodeChangeEntry => ({
    id: s.id,
    name: s.name,
    type: s.type,
    frameId: s.frameId,
    frameName: s.frameName,
    ...(s.text ? { text: clip(s.text) } : {}),
  });

  for (const [id, cur] of current) {
    const base = baseline.get(id);
    if (!base) {
      // A node is "added" only if its nearest surviving ancestor context is not
      // itself newly added — otherwise a new frame reports thousands of adds.
      // Exception: a top-level frame ALWAYS gets its own entry, even inside a
      // new section — annotations may only anchor to ids in added/modified, so a
      // new frame must be addressable, not swallowed by its section's entry.
      const parentAlsoNew =
        cur.parentId && !baseline.has(cur.parentId) && current.has(cur.parentId);
      if (parentAlsoNew && cur.frameId !== cur.id) continue;
      const e = entry(cur);
      if (!cur.visible) e.hidden = true;
      if (cur.loose) e.loose = true;
      added.push(e);
      continue;
    }
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (base.name !== cur.name) changes.name = { from: base.name, to: cur.name };
    if ((base.text ?? "") !== (cur.text ?? ""))
      changes.text = { from: clip(base.text ?? ""), to: clip(cur.text ?? "") };
    if ((base.fills ?? "") !== (cur.fills ?? ""))
      changes.fills = { from: base.fills ?? null, to: cur.fills ?? null };
    if ((base.tokens ?? "") !== (cur.tokens ?? ""))
      changes.tokens = { from: base.tokens ?? null, to: cur.tokens ?? null };
    // Section resize is canvas housekeeping, not a design change; loose-object
    // moves are note shuffling.
    if (cur.type !== "SECTION" && !cur.loose && boxChanged(base.box, cur.box))
      changes.box = { from: base.box ?? null, to: cur.box ?? null };
    if ((base.componentId ?? "") !== (cur.componentId ?? ""))
      changes.component = { from: base.componentId ?? null, to: cur.componentId ?? null };
    if ((base.variant ?? "") !== (cur.variant ?? ""))
      changes.variant = { from: base.variant ?? null, to: cur.variant ?? null };
    if (base.visible !== cur.visible) changes.visible = { from: base.visible, to: cur.visible };
    // Moving a top-level frame between the canvas and sections (or between
    // sections) is canvas organization — tidying frames into a section after
    // hand-off must not mark every frame "modified". Reparenting anywhere else
    // (a node moved between frames/containers) is a real structural change.
    const topFrameBothVersions = base.frameId === base.id && cur.frameId === cur.id;
    if (base.parentId !== cur.parentId && !topFrameBothVersions)
      changes.reparented = { from: base.parentId, to: cur.parentId };
    if ((base.opacity ?? 1) !== (cur.opacity ?? 1))
      changes.opacity = { from: base.opacity ?? 1, to: cur.opacity ?? 1 };
    if ((base.radius ?? "") !== (cur.radius ?? ""))
      changes.radius = { from: base.radius ?? null, to: cur.radius ?? null };
    if ((base.strokes ?? "") !== (cur.strokes ?? ""))
      changes.stroke = { from: base.strokes ?? null, to: cur.strokes ?? null };
    if ((base.effects ?? "") !== (cur.effects ?? ""))
      changes.effect = { from: base.effects ?? null, to: cur.effects ?? null };
    if ((base.font ?? "") !== (cur.font ?? ""))
      changes.font = { from: base.font ?? null, to: cur.font ?? null };
    if (Object.keys(changes).length > 0) {
      const e = { ...entry(cur), changes };
      if (!base.visible && !cur.visible) e.hidden = true;
      if (cur.loose) e.loose = true;
      modified.push(e);
    }
  }

  for (const [id, base] of baseline) {
    if (current.has(id)) continue;
    // Same collapse as adds: report the topmost removed node, not its whole
    // subtree — but a removed FRAME always gets its own entry (mirror of adds).
    const parentAlsoGone =
      base.parentId && baseline.has(base.parentId) && !current.has(base.parentId);
    if (parentAlsoGone && base.frameId !== base.id) continue;
    const e = entry(base);
    if (!base.visible) e.hidden = true;
    if (base.loose) e.loose = true;
    removed.push(e);
  }

  // Frame rollup — current frames first (canvas order), then frames that were removed.
  const frameStatus = new Map<string, FrameChange>();
  for (const s of current.values()) {
    if (s.frameId === s.id) {
      frameStatus.set(s.id, {
        id: s.id,
        name: s.name,
        status: baseline.has(s.id) ? "unchanged" : "added",
        changedNodes: 0,
      });
    }
  }
  for (const s of baseline.values()) {
    if (s.frameId === s.id && !current.has(s.id)) {
      frameStatus.set(s.id, { id: s.id, name: s.name, status: "removed", changedNodes: 0 });
    }
  }
  // Hidden and loose changes don't pull a frame into review scope — a frame
  // whose only edits are on invisible layers or working notes isn't "modified"
  // for the reviewer. The entries stay in the lists, flagged, for transparency.
  const bump = (e: NodeChangeEntry) => {
    if (e.hidden || e.loose || !e.frameId) return;
    const f = frameStatus.get(e.frameId);
    if (!f) return;
    f.changedNodes++;
    if (f.status === "unchanged") f.status = "modified";
  };
  for (const list of [added, modified]) for (const e of list) bump(e);
  for (const e of removed) bump(e);

  const frames = [...frameStatus.values()];
  const cap = (list: NodeChangeEntry[]) => {
    if (list.length <= maxChanges) return list;
    truncated += list.length - maxChanges;
    return list.slice(0, maxChanges);
  };

  return {
    frames,
    added: cap(added),
    removed: cap(removed),
    modified: cap(modified),
    summary: {
      framesAdded: frames.filter((f) => f.status === "added").length,
      framesRemoved: frames.filter((f) => f.status === "removed").length,
      framesModified: frames.filter((f) => f.status === "modified").length,
      framesUnchanged: frames.filter((f) => f.status === "unchanged").length,
      nodesAdded: added.length,
      nodesRemoved: removed.length,
      nodesModified: modified.length,
      hiddenChanges: [...added, ...removed, ...modified].filter((e) => e.hidden).length,
      looseChanges: [...added, ...removed, ...modified].filter((e) => e.loose).length,
      truncated,
    },
  };
}
