import {
  FigmaColor,
  FigmaNode,
  FrameSummary,
  GlobalVars,
  ReadSummary,
  ResolveContext,
  SectionSummary,
  SimplifiedContrast,
  SimplifiedEffect,
  SimplifiedFill,
  SimplifiedFont,
  SimplifiedNode,
  SimplifiedStroke,
} from "./types.js";
import { compositeOver, contrastRatio, isLargeText, passesAA } from "./contrast.js";

/** Placeholder name when a fill is variable-bound but the variable lives in a
 * library we can't resolve (only local variables resolve to names). Keeps the
 * "this is tokenized" signal instead of silently dropping it. */
export const UNRESOLVED_TOKEN = "⟨library token — name unresolved⟩";

const WHITE: FigmaColor = { r: 1, g: 1, b: 1, a: 1 };

/**
 * Vector primitives whose subtrees are pure path noise — an icon can nest
 * dozens of these. We emit the node (it may carry a fill worth flagging) but
 * stop descending, which removes the single biggest source of read bloat.
 */
export const VECTOR_TYPES = new Set([
  "VECTOR",
  "BOOLEAN_OPERATION",
  "STAR",
  "LINE",
  "ELLIPSE",
  "REGULAR_POLYGON",
  "SLICE",
]);

export const RENDERABLE_FRAME_TYPES = new Set([
  "FRAME",
  "COMPONENT",
  "COMPONENT_SET",
  "SECTION",
  "GROUP",
  "INSTANCE",
]);

/** Node types that mark a subtree as containing an actual designed screen —
 * used to tell a canvas-level GROUP of working notes apart from a GROUP that
 * merely wraps real frames. */
const REAL_FRAME_TYPES = new Set(["FRAME", "COMPONENT", "COMPONENT_SET", "INSTANCE"]);

/**
 * A GROUP sitting outside any frame (directly on the canvas, or in a section)
 * that contains no real frame anywhere under it is a grouped pile of working
 * notes — text, arrows, scratch shapes. Designers group their notes constantly;
 * treating such a group as a "screen" made its contents critique surface and
 * listed it as a frame (alpha feedback id-12's grouped variant).
 */
export function isLooseGroup(node: FigmaNode): boolean {
  if (node.type !== "GROUP") return false;
  const containsRealFrame = (n: FigmaNode): boolean =>
    (n.children ?? []).some((c) => REAL_FRAME_TYPES.has(c.type) || containsRealFrame(c));
  return !containsRealFrame(node);
}

function toFrameSummary(n: FigmaNode, section: { id: string; name: string } | null): FrameSummary {
  const s: FrameSummary = {
    id: n.id,
    name: n.name,
    type: n.type,
    box: n.absoluteBoundingBox ?? undefined,
    childCount: (n.children ?? []).length,
  };
  if (section) s.section = section;
  return s;
}

/**
 * List the frames ("screens") on a page canvas. Sections are transparent
 * grouping: their descendant frames are emitted individually (with `section`
 * attribution), never the section itself — a 20,000px section is useless as a
 * review or screenshot unit. A section whose children aren't loaded (shallow
 * read, no hydration) falls back to a single entry for the section, preserving
 * the pre-section behavior.
 */
export function listFrames(canvas: FigmaNode): FrameSummary[] {
  const out: FrameSummary[] = [];
  const visit = (nodes: FigmaNode[], section: { id: string; name: string } | null) => {
    for (const n of nodes) {
      if (n.type === "SECTION") {
        if (!n.children?.length) {
          out.push(toFrameSummary(n, section)); // un-hydrated (or empty) — keep it visible
          continue;
        }
        const name = section ? `${section.name} / ${n.name}` : n.name;
        visit(n.children, { id: n.id, name });
      } else if (RENDERABLE_FRAME_TYPES.has(n.type)) {
        if (isLooseGroup(n)) continue; // grouped working notes, not a screen
        out.push(toFrameSummary(n, section));
      }
    }
  };
  visit(canvas.children ?? [], null);
  return out;
}

/** List the sections on a page canvas (nested sections join names with " / "),
 * with a count of the renderable frames anywhere under each. */
export function listSections(canvas: FigmaNode): SectionSummary[] {
  const countFrames = (nodes: FigmaNode[]): number => {
    let c = 0;
    for (const n of nodes) {
      if (n.type === "SECTION") c += countFrames(n.children ?? []);
      else if (RENDERABLE_FRAME_TYPES.has(n.type)) c++;
    }
    return c;
  };
  const out: SectionSummary[] = [];
  const visit = (nodes: FigmaNode[], parentName: string | null) => {
    for (const n of nodes) {
      if (n.type !== "SECTION") continue;
      const name = parentName ? `${parentName} / ${n.name}` : n.name;
      out.push({
        id: n.id,
        name,
        box: n.absoluteBoundingBox ?? undefined,
        frameCount: countFrames(n.children ?? []),
      });
      visit(n.children ?? [], name);
    }
  };
  visit(canvas.children ?? [], null);
  return out;
}

/**
 * Graft `getNodes` subtree results onto matching SECTION nodes of a
 * shallow-read canvas, so section contents become visible to listFrames /
 * listSections. A depth-capped file read stops at the section node; this fills
 * in what one extra nodes call fetched. Mutates and returns the canvas.
 */
export function hydrateSectionChildren(
  canvas: FigmaNode,
  docs: Record<string, FigmaNode | undefined>,
): FigmaNode {
  const visit = (nodes: FigmaNode[]) => {
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].type !== "SECTION") continue;
      const doc = docs[nodes[i].id];
      if (doc) nodes[i] = doc;
      visit(nodes[i].children ?? []); // nested sections may need hydration too
    }
  };
  visit(canvas.children ?? []);
  return canvas;
}

/** Find a node by id anywhere under a root. */
export function findNode(root: FigmaNode, nodeId: string): FigmaNode | null {
  if (root.id === nodeId) return root;
  for (const child of root.children ?? []) {
    const hit = findNode(child, nodeId);
    if (hit) return hit;
  }
  return null;
}

/** Ancestor path from root to a node (inclusive of both ends), or null. Used to
 * resolve a link to a NESTED node up to its containing top-level frame. */
export function findPath(root: FigmaNode, nodeId: string): FigmaNode[] | null {
  if (root.id === nodeId) return [root];
  for (const child of root.children ?? []) {
    const sub = findPath(child, nodeId);
    if (sub) return [root, ...sub];
  }
  return null;
}

/** Interns a value into a keyed table, returning a stable short ref. Identical values share a ref. */
function interner<T>(prefix: string) {
  const byJson = new Map<string, string>();
  const table: Record<string, T> = {};
  let n = 0;
  return {
    table,
    ref(value: T): string {
      const k = JSON.stringify(value);
      const existing = byJson.get(k);
      if (existing) return existing;
      const key = `${prefix}${++n}`;
      byJson.set(k, key);
      table[key] = value;
      return key;
    },
  };
}

function toHex(c: { r: number; g: number; b: number }): string {
  const h = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

/**
 * Topmost visible solid fill on a node with its effective alpha (paint opacity ×
 * color alpha), or null. Figma's fills array is bottom-to-top, so the LAST solid
 * is the one actually seen — taking the first measured contrast against a paint
 * hidden under the others. `obscured` is true when a visible non-solid paint
 * (gradient/image) sits ABOVE the chosen solid, so the rendered color is unknown.
 */
function topSolidFill(
  node: FigmaNode,
): { color: FigmaColor; alpha: number; obscured: boolean } | null {
  const paints = node.fills ?? [];
  for (let i = paints.length - 1; i >= 0; i--) {
    const p = paints[i];
    if (p.type === "SOLID" && p.visible !== false && p.color) {
      const obscured = paints
        .slice(i + 1)
        .some((f) => f.visible !== false && f.type && f.type !== "SOLID");
      return { color: p.color, alpha: (p.opacity ?? 1) * (p.color.a ?? 1), obscured };
    }
  }
  return null;
}

/** Do two boxes overlap (with a small tolerance so edge-touching doesn't count)? */
function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  const EPS = 1;
  return (
    a.x + EPS < b.x + b.width &&
    b.x + EPS < a.x + a.width &&
    a.y + EPS < b.y + b.height &&
    b.y + EPS < a.y + a.height
  );
}

/** True when any visible painted node in this subtree overlaps `box` — used to
 * detect a sibling card/plate drawn behind a text (not via the ancestor chain). */
function paintedSubtreeOverlaps(
  node: FigmaNode,
  box: { x: number; y: number; width: number; height: number },
): boolean {
  if (node.visible === false) return false;
  if (node.type !== "TEXT") {
    const painted = (node.fills ?? []).some(
      (f) => f.visible !== false && (f.type !== "SOLID" || f.color),
    );
    if (painted && node.absoluteBoundingBox && boxesOverlap(node.absoluteBoundingBox, box)) {
      return true;
    }
  }
  return (node.children ?? []).some((c) => paintedSubtreeOverlaps(c, box));
}

/**
 * True if the node paints any visible non-solid fill (gradient / image / video).
 * Such a backdrop can't be reduced to a single color, so any contrast measured
 * for descendants is against the wrong color and must be marked low-confidence.
 */
function hasNonSolidPaint(node: FigmaNode): boolean {
  return (node.fills ?? []).some((f) => f.visible !== false && f.type && f.type !== "SOLID");
}

function extractFills(node: FigmaNode): {
  fills?: SimplifiedFill[];
  hardcoded: boolean;
} {
  const paints = (node.fills ?? []).filter(
    (p) => p.type === "SOLID" && p.visible !== false && p.color,
  );
  if (paints.length === 0) return { hardcoded: false };

  const styled = Boolean(node.styles?.fill);
  const bound = Boolean(
    node.boundVariables && (node.boundVariables as Record<string, unknown>).fills,
  );

  const fills: SimplifiedFill[] = paints.map((p) => ({
    hex: toHex(p.color!),
    opacity: (p.opacity ?? 1) * (p.color!.a ?? 1),
    bound,
    styled,
  }));

  return { fills, hardcoded: !styled && !bound };
}

/** Visible stroke paints with the node's stroke weight and binding flags, or undefined. */
function extractStrokes(node: FigmaNode): SimplifiedStroke[] | undefined {
  const visible = (node.strokes ?? []).filter(
    (p) => p.type === "SOLID" && p.visible !== false && p.color,
  );
  if (!visible.length) return undefined;
  const styled = Boolean(node.styles?.stroke);
  const bound = Boolean(
    node.boundVariables && (node.boundVariables as Record<string, unknown>).strokes,
  );
  const weight = node.strokeWeight ?? 1;
  return visible.map((p) => ({ hex: toHex(p.color!), weight, bound, styled }));
}

/** Visible effects (shadows/blurs), summarized. */
function extractEffects(node: FigmaNode): SimplifiedEffect[] | undefined {
  const visible = (node.effects ?? []).filter((e) => e.visible !== false && e.type);
  if (!visible.length) return undefined;
  return visible.map((e) => ({
    type: e.type,
    ...(e.radius !== undefined ? { radius: e.radius } : {}),
    ...(e.color ? { hex: toHex(e.color) } : {}),
  }));
}

/** Typography for TEXT nodes, or undefined when the payload carries none. */
function extractFont(node: FigmaNode): SimplifiedFont | undefined {
  if (node.type !== "TEXT" || !node.style) return undefined;
  const s = node.style;
  if (s.fontSize === undefined && !s.fontFamily && s.fontWeight === undefined) return undefined;
  return {
    ...(s.fontFamily ? { family: s.fontFamily } : {}),
    ...(s.fontSize !== undefined ? { size: s.fontSize } : {}),
    ...(s.fontWeight !== undefined ? { weight: s.fontWeight } : {}),
    ...(s.lineHeightPx !== undefined ? { lineHeight: Math.round(s.lineHeightPx * 10) / 10 } : {}),
  };
}

/** Corner radius: per-corner array when non-uniform, single number otherwise. */
function extractRadius(node: FigmaNode): number | number[] | undefined {
  const per = node.rectangleCornerRadii;
  if (per && per.some((r) => r > 0)) {
    return per.every((r) => r === per[0]) ? per[0] : per;
  }
  return node.cornerRadius && node.cornerRadius > 0 ? node.cornerRadius : undefined;
}

/** Count a whole raw subtree — used so `truncated` reflects everything NOT
 * emitted when the maxNodes cap hits, not just the nodes that reached the queue
 * (skipped nodes' children never enqueue, which badly undercounted). */
function countSubtree(node: FigmaNode): number {
  let c = 1;
  for (const child of node.children ?? []) c += countSubtree(child);
  return c;
}

/** Resolve a node's bound variables to token names, by property. */
function resolveTokens(
  node: FigmaNode,
  ctx: ResolveContext,
): Record<string, string> | undefined {
  const bv = node.boundVariables as
    | Record<string, unknown>
    | undefined;
  if (!bv) return undefined;
  const out: Record<string, string> = {};
  for (const [prop, val] of Object.entries(bv)) {
    const alias = Array.isArray(val) ? val[0] : val;
    const id = (alias as { id?: string } | undefined)?.id;
    if (!id) continue;
    // Keep the property even when the name doesn't resolve (library variable):
    // the binding itself is meaningful — it tells the skill the prop is tokenized.
    out[prop] = ctx.variables[id]?.name ?? UNRESOLVED_TOKEN;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Find the CANVAS (page) node that contains a given node id. */
export function findCanvasContaining(
  canvases: FigmaNode[],
  nodeId: string,
): FigmaNode | null {
  const contains = (n: FigmaNode): boolean =>
    n.id === nodeId || (n.children ?? []).some(contains);
  for (const c of canvases) {
    if (contains(c)) return c;
  }
  return null;
}

export interface SimplifyOptions {
  includeHidden?: boolean;
  /** stop descending into vector primitives (icon path noise). Default true. */
  collapseVectors?: boolean;
  /** hard cap on emitted nodes; extras are counted in summary.truncated. Default 4000. */
  maxNodes?: number;
}

/** Flatten a page/frame subtree into the simplified, enriched payload with hoisted styles. */
export function simplifyPage(
  root: FigmaNode,
  opts: SimplifyOptions,
  ctx: ResolveContext,
): { nodes: SimplifiedNode[]; globalVars: GlobalVars; summary: ReadSummary } {
  const includeHidden = Boolean(opts.includeHidden);
  const collapseVectors = opts.collapseVectors !== false;
  const maxNodes = opts.maxNodes ?? 4000;

  const out: SimplifiedNode[] = [];
  const fillsTable = interner<SimplifiedFill[]>("F");
  const tokensTable = interner<Record<string, string>>("V");
  const strokesTable = interner<SimplifiedStroke[]>("S");
  const effectsTable = interner<SimplifiedEffect[]>("E");
  const fontsTable = interner<SimplifiedFont>("T");
  let textCount = 0;
  let hardcodedColorCount = 0;
  let contrastChecked = 0;
  let contrastFailures = 0;
  let truncated = 0;
  let looseObjects = 0;
  let annotated = 0;
  let overriddenNodes = 0;

  // Breadth-first so the maxNodes cap degrades fairly: every top-level frame is
  // reached before any single frame is walked deep. A depth-first cap would emit
  // one frame in full and drop the later frames entirely.
  type RGB = { r: number; g: number; b: number };
  const queue: Array<{
    node: FigmaNode;
    parentId: string | null;
    bg: RGB | null;
    bgConfident: boolean;
    /** id of the node whose fill produced `bg` — the sibling-backdrop check walks up to it */
    bgOwnerId: string | null;
    /** product of layer opacities between the bg owner and this node */
    cumAlpha: number;
    inInstance: boolean;
    inFrame: boolean;
    /** nearest enclosing INSTANCE's overrides: descendant id → overridden fields */
    overrides: Map<string, string[]> | null;
  }> = [
    {
      node: root,
      parentId: null,
      bg: null,
      bgConfident: true,
      bgOwnerId: null,
      cumAlpha: 1,
      inInstance: false,
      inFrame: false,
      overrides: null,
    },
  ];

  // Raw nodes by id (parents visit before children in BFS) — for the
  // sibling-backdrop post-pass below.
  const rawById = new Map<string, { node: FigmaNode; parentId: string | null }>();
  // TEXT nodes that got a confident contrast, with the bg owner to walk up to.
  const contrastTexts: Array<{ sn: SimplifiedNode; bgOwnerId: string | null }> = [];

  while (queue.length > 0) {
    const {
      node,
      parentId,
      bg: inheritedBg,
      bgConfident: inheritedConfident,
      bgOwnerId,
      cumAlpha,
      inInstance,
      inFrame,
      overrides,
    } = queue.shift()!;

    if (!includeHidden && node.visible === false) continue;

    if (out.length >= maxNodes) {
      // Over budget — skip this node AND its never-enqueued subtree, and count
      // all of it, so `truncated` honestly reflects what wasn't seen.
      truncated += countSubtree(node);
      continue;
    }

    rawById.set(node.id, { node, parentId });

    const { fills, hardcoded } = extractFills(node);
    const ownFill = topSolidFill(node);
    // Sections are canvas organization, not design: their own styling
    // (fill, tokens) is never critique surface — hardcoded values on a
    // section are fine. Suppress the styling report but keep the node (and
    // keep its fill as background context for contrast below).
    const isSection = node.type === "SECTION";

    const sn: SimplifiedNode = {
      id: node.id,
      name: node.name,
      type: node.type,
      parentId,
      box: node.absoluteBoundingBox ?? undefined,
    };

    if (inInstance) sn.inInstance = true;

    // Inside an instance, a node the designer OVERRODE (text, fill, …) is
    // authored work — valid critique surface, unlike pristine component
    // internals. The enclosing INSTANCE's `overrides` says which ones.
    if (inInstance && overrides?.has(node.id)) {
      sn.overridden = true;
      const fields = overrides.get(node.id);
      if (fields?.length) sn.overriddenFields = fields;
      overriddenNodes++;
    }

    // Anything not inside a frame (directly on the canvas, or in a section but
    // outside its frames) is a working note / stray object, not design. A GROUP
    // out there only counts as a frame if it actually wraps one — a grouped
    // pile of notes is loose, and so is everything inside it.
    const frameish =
      !isSection &&
      RENDERABLE_FRAME_TYPES.has(node.type) &&
      !(node.type === "GROUP" && !inFrame && isLooseGroup(node));
    if (!inFrame && !frameish && !isSection && node.type !== "CANVAS") {
      sn.looseObject = true;
      looseObjects++;
    }

    if (node.characters) {
      sn.text = node.characters;
      textCount++;
    }

    // Design Mode annotations = the designer's stated intent for this node.
    // Property-only annotations (no label) carry no intent text — skipped.
    const notes = (node.annotations ?? [])
      .map((a) => a.label ?? a.labelMarkdown)
      .filter((s): s is string => Boolean(s));
    if (notes.length) {
      sn.annotations = notes;
      annotated++;
    }

    if (fills && !isSection) sn.fillsRef = fillsTable.ref(fills);
    if (hardcoded && !isSection) {
      sn.hardcodedColor = true;
      hardcodedColorCount++;
    }

    if (!isSection) {
      // Resolved style names
      const fillStyleId = node.styles?.fill;
      if (fillStyleId && ctx.styles[fillStyleId]) sn.fillStyle = ctx.styles[fillStyleId].name;
      const textStyleId = node.styles?.text;
      if (textStyleId && ctx.styles[textStyleId]) sn.textStyle = ctx.styles[textStyleId].name;

      // Resolved variable (token) names
      const tokens = resolveTokens(node, ctx);
      if (tokens) sn.tokensRef = tokensTable.ref(tokens);

      // Style properties the model was previously blind to (radius drift,
      // hardcoded borders, shadow inconsistency, typography values) — hoisted
      // like fills so the payload stays small.
      const radius = extractRadius(node);
      if (radius !== undefined) sn.cornerRadius = radius;
      const strokes = extractStrokes(node);
      if (strokes) sn.strokesRef = strokesTable.ref(strokes);
      const effects = extractEffects(node);
      if (effects) sn.effectsRef = effectsTable.ref(effects);
      const font = extractFont(node);
      if (font) sn.fontRef = fontsTable.ref(font);
      if (node.layoutMode && node.layoutMode !== "NONE") {
        sn.layout = {
          mode: node.layoutMode,
          ...(node.itemSpacing !== undefined ? { gap: node.itemSpacing } : {}),
          ...(node.paddingTop !== undefined ||
          node.paddingRight !== undefined ||
          node.paddingBottom !== undefined ||
          node.paddingLeft !== undefined
            ? {
                padding: [
                  node.paddingTop ?? 0,
                  node.paddingRight ?? 0,
                  node.paddingBottom ?? 0,
                  node.paddingLeft ?? 0,
                ] as [number, number, number, number],
              }
            : {}),
        };
      }
    }

    // Component label — name + remote (library) flag resolve from the file's
    // components map; `remote: true` marks design-system chrome whose internals
    // aren't critique surface.
    if (node.type === "INSTANCE") {
      const variant = node.componentProperties
        ? Object.entries(node.componentProperties)
            .map(([k, v]) => `${k}=${String(v.value)}`)
            .join(", ")
        : undefined;
      const def = node.componentId ? ctx.components[node.componentId] : undefined;
      sn.component = { id: node.componentId, name: def?.name, remote: def?.remote, variant };
    }

    // Contrast for TEXT against the nearest ancestor background. The text color
    // is composited over its full effective alpha — paint opacity × the text's
    // own layer opacity × ancestor layer opacities since the background — so a
    // faded text isn't scored at its full-strength color. Confidence also drops
    // when a gradient/image paint sits above the text's own solid (rendered
    // color unknown).
    if (node.type === "TEXT" && ownFill && inheritedBg) {
      const textAlpha = ownFill.alpha * (node.opacity ?? 1) * cumAlpha;
      const textColor =
        textAlpha < 0.999 ? compositeOver(ownFill.color, textAlpha, inheritedBg) : ownFill.color;
      const ratio = Math.round(contrastRatio(textColor, inheritedBg) * 100) / 100;
      const largeText = isLargeText(node.style?.fontSize, node.style?.fontWeight);
      const ok = passesAA(ratio, largeText);
      const confident = inheritedConfident && !ownFill.obscured;
      const contrast: SimplifiedContrast = {
        ratio,
        against: toHex(inheritedBg),
        passesAA: ok,
        largeText,
        bgConfident: confident,
      };
      sn.contrast = contrast;
      contrastChecked++;
      // Only a failure against a trustworthy background is actionable; a "fail"
      // measured over a gradient/image/assumed-white backdrop is likely spurious.
      if (!ok && confident) contrastFailures++;
      if (confident) contrastTexts.push({ sn, bgOwnerId });
    }

    out.push(sn);

    // Stop at vector primitives — their subtree is path noise, not critique surface.
    if (collapseVectors && VECTOR_TYPES.has(node.type)) continue;

    // Containers with a solid fill become the background for descendants.
    // Translucent fills (paint alpha × the node's LAYER opacity) are composited
    // over what's behind them so the inherited background stays an accurate
    // opaque color. Track whether that background is trustworthy: a
    // gradient/image painted ABOVE the solid, or compositing over assumed
    // white, means descendants' contrast is measured against an unknown backdrop.
    let childBg = inheritedBg;
    let childConfident = inheritedConfident;
    let childBgOwner = bgOwnerId;
    let childCumAlpha = cumAlpha * (node.opacity ?? 1);
    if (node.type !== "TEXT") {
      const effAlpha = ownFill ? ownFill.alpha * (node.opacity ?? 1) : 0;
      if (ownFill && effAlpha >= 0.999) {
        // Opaque solid fully determines the backdrop — confident unless a
        // gradient/image is painted above it (rendered color unknown).
        childBg = ownFill.color;
        childConfident = !ownFill.obscured;
        childBgOwner = node.id;
        childCumAlpha = 1;
      } else if (ownFill) {
        // Translucent solid: composite over what's behind. Trustworthy only if
        // that base was a real, known background (not assumed white) and nothing
        // non-solid sits above this layer's solid.
        childBg = compositeOver(ownFill.color, effAlpha, inheritedBg ?? WHITE);
        childConfident = inheritedBg !== null && inheritedConfident && !ownFill.obscured;
        childBgOwner = node.id;
        childCumAlpha = 1;
      } else if (hasNonSolidPaint(node)) {
        // Gradient/image with no solid fill — keep the inherited bg for a rough
        // ratio, but descendants now sit over a backdrop we can't resolve.
        childConfident = false;
        childBgOwner = node.id;
        childCumAlpha = 1;
      }
    }
    // Entering an INSTANCE: its `overrides` list which descendants the designer
    // changed. Merge over any outer instance's map (nested instances).
    let childOverrides = overrides;
    if (node.type === "INSTANCE" && node.overrides?.length) {
      childOverrides = new Map(overrides ?? []);
      for (const o of node.overrides) childOverrides.set(o.id, o.overriddenFields ?? []);
    }
    for (const child of node.children ?? []) {
      queue.push({
        node: child,
        parentId: node.id,
        bg: childBg,
        bgConfident: childConfident,
        bgOwnerId: childBgOwner,
        cumAlpha: childCumAlpha,
        inInstance: inInstance || node.type === "INSTANCE",
        inFrame: inFrame || frameish,
        overrides: childOverrides,
      });
    }
  }

  // Sibling-backdrop demotion (conservative). The measured background comes from
  // an ANCESTOR's fill, but designs frequently draw the real backdrop as a
  // sibling — a card/plate rectangle behind the text inside the same frame. The
  // ancestor walk can't see it, so white-text-on-sibling-dark-card scored
  // against the white frame as a confident AA failure (the classic false
  // positive). We don't try to compute the true backdrop; when any visible
  // painted sibling subtree overlaps the text between it and the node that
  // provided the background, we stop claiming confidence.
  for (const { sn, bgOwnerId } of contrastTexts) {
    if (!sn.contrast?.bgConfident || !sn.box) continue;
    let childId = sn.id;
    let pid = rawById.get(sn.id)?.parentId ?? null;
    let demote = false;
    while (pid && !demote) {
      const parent = rawById.get(pid);
      if (!parent) break;
      for (const sib of parent.node.children ?? []) {
        if (sib.id === childId) continue;
        if (paintedSubtreeOverlaps(sib, sn.box)) {
          demote = true;
          break;
        }
      }
      if (pid === bgOwnerId) break; // levels above the bg owner sit behind its opaque fill
      childId = pid;
      pid = parent.parentId;
    }
    if (demote) {
      if (!sn.contrast.passesAA) contrastFailures--; // was counted as a confident failure
      sn.contrast.bgConfident = false;
    }
  }
  return {
    nodes: out,
    globalVars: {
      fills: fillsTable.table,
      tokens: tokensTable.table,
      strokes: strokesTable.table,
      effects: effectsTable.table,
      fonts: fontsTable.table,
    },
    summary: {
      nodeCount: out.length,
      textCount,
      hardcodedColorCount,
      variablesResolved: Object.keys(ctx.variables).length > 0,
      contrastChecked,
      contrastFailures,
      fillDefs: Object.keys(fillsTable.table).length,
      tokenDefs: Object.keys(tokensTable.table).length,
      strokeDefs: Object.keys(strokesTable.table).length,
      effectDefs: Object.keys(effectsTable.table).length,
      fontDefs: Object.keys(fontsTable.table).length,
      truncated,
      looseObjects,
      annotated,
      overriddenNodes,
    },
  };
}
