// Minimal shapes for the parts of the Figma REST response we use.

export interface FigmaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface FigmaPaint {
  type: string;
  visible?: boolean;
  opacity?: number;
  color?: FigmaColor;
}

export interface FigmaBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FigmaTextStyle {
  fontSize?: number;
  fontWeight?: number;
  fontFamily?: string;
  lineHeightPx?: number;
  textAlignHorizontal?: string;
}

export interface FigmaEffect {
  type: string;
  visible?: boolean;
  radius?: number;
  color?: FigmaColor;
  offset?: { x: number; y: number };
}

export interface FigmaPrototypeAction {
  type?: string;
  destinationId?: string | null;
  destinationNodeId?: string | null;
  navigation?: string;
  url?: string;
  preserveScrollPosition?: boolean;
  overlayRelativePosition?: { x: number; y: number };
}

export interface FigmaReaction {
  trigger?: { type?: string; delay?: number; device?: string; keyCodes?: number[] };
  /** Older REST payloads expose one action; newer payloads may expose actions. */
  action?: FigmaPrototypeAction;
  actions?: FigmaPrototypeAction[];
}

export interface FigmaNode {
  id: string;
  name: string;
  type: string;
  visible?: boolean;
  /** Layer opacity (0..1, default 1) — applies to the node's fill AND subtree. */
  opacity?: number;
  children?: FigmaNode[];
  absoluteBoundingBox?: FigmaBox | null;
  characters?: string;
  style?: FigmaTextStyle;
  fills?: FigmaPaint[];
  strokes?: FigmaPaint[];
  strokeWeight?: number;
  effects?: FigmaEffect[];
  cornerRadius?: number;
  /** Per-corner radii [topLeft, topRight, bottomRight, bottomLeft] when non-uniform. */
  rectangleCornerRadii?: number[];
  /** Auto-layout properties (frames). */
  layoutMode?: string;
  itemSpacing?: number;
  paddingLeft?: number;
  paddingRight?: number;
  paddingTop?: number;
  paddingBottom?: number;
  styles?: Record<string, string>;
  boundVariables?: Record<string, unknown>;
  componentId?: string;
  componentProperties?: Record<string, { value: unknown; type: string }>;
  /** On INSTANCE nodes: which descendant nodes carry designer overrides. */
  overrides?: Array<{ id: string; overriddenFields?: string[] }>;
  /** Design Mode annotations attached to the node. In practice each carries a
   * `label` (free text); property-only annotations may carry `properties`
   * with no label. */
  annotations?: Array<{
    label?: string;
    labelMarkdown?: string;
    categoryId?: string;
    properties?: Array<{ type: string }>;
  }>;
  /** Prototype connections retained by the REST API. */
  reactions?: FigmaReaction[];
  /** Legacy prototype destination used by older Figma response shapes. */
  transitionNodeID?: string;
  /** Page-level named prototype entry points. */
  flowStartingPoints?: Array<{ nodeId: string; name: string }>;
}

// Resolution context built from the file's style map + the local variables API.
export interface ResolveContext {
  styles: Record<string, { name: string; styleType?: string }>;
  variables: Record<string, { name: string; resolvedType?: string }>;
  /** Component definitions from the file/nodes response — resolves an INSTANCE's
   * componentId to a name, whether it comes from a library (remote), and the
   * component key (used to resolve which library it comes from). */
  components: Record<string, { name: string; remote?: boolean; key?: string }>;
}

// --- Simplified payload returned to the skill ---

export interface SimplifiedFill {
  hex: string;
  opacity: number;
  /** bound to a Figma variable (semantic token) */
  bound: boolean;
  /** bound to a paint style */
  styled: boolean;
}

export interface SimplifiedContrast {
  ratio: number;
  against: string; // background hex the text was compared to
  passesAA: boolean;
  largeText: boolean;
  /**
   * Whether the measured ratio is trustworthy. False when the real background
   * is a gradient, image, or assumed white the heuristic can't see; when a
   * painted sibling (a card/plate behind the text) overlaps the text so the
   * ancestor-derived background may be wrong; or when a gradient/image paint
   * sits above the text's own solid fill. In all those cases the ratio/passesAA
   * may be measured against the wrong colors and must not be flagged as a failure.
   */
  bgConfident: boolean;
}

export interface SimplifiedNode {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  box?: FigmaBox;
  text?: string;
  /** key into globalVars.fills — the fill set is hoisted to dedup repeats across the tree */
  fillsRef?: string;
  /** resolved paint-style name, if the fill is bound to a style */
  fillStyle?: string;
  /** resolved text-style name, if the text is bound to a style */
  textStyle?: string;
  /** key into globalVars.tokens — resolved variable (token) names by property, hoisted to dedup */
  tokensRef?: string;
  component?: {
    id?: string;
    name?: string;
    remote?: boolean;
    variant?: string;
    /** name of the library file the component comes from, when resolvable */
    library?: string;
    /** the component's library is on the excluded list (EXCLUDED_LIBRARIES, e.g. a
     * spec/flow marker kit) — not critique surface at all, not even usage */
    excluded?: boolean;
  };
  /** Node lives inside a component INSTANCE — reproduced component internals,
   * not authored design. Critique the instance's usage, not these nodes. */
  inInstance?: boolean;
  /** Node is inside an instance BUT the designer overrode it (text, fill, …) —
   * the override is authored work and IS valid critique surface, unlike
   * pristine component internals. `overriddenFields` says what was changed. */
  overridden?: boolean;
  overriddenFields?: string[];
  /** Corner radius (uniform number, or [tl, tr, br, bl] when per-corner). */
  cornerRadius?: number | number[];
  /** key into globalVars.strokes — visible stroke paints, hoisted */
  strokesRef?: string;
  /** key into globalVars.effects — visible effects (shadows/blurs), hoisted */
  effectsRef?: string;
  /** key into globalVars.fonts — typography for TEXT nodes, hoisted */
  fontRef?: string;
  /** Auto-layout: mode, item gap, padding [top, right, bottom, left]. */
  layout?: { mode: string; gap?: number; padding?: [number, number, number, number] };
  /** Node sits directly on the canvas or in a section, not inside any frame —
   * a working note / stray object, never critique surface. */
  looseObject?: boolean;
  /** Design Mode annotation labels the designer attached to this node — stated
   * intent (placeholder text, behavior, constraints). Read them before
   * flagging the node; an annotation may already answer the question. */
  annotations?: string[];
  /** solid fill with no token/style binding — theming + contrast risk */
  hardcodedColor?: boolean;
  /** WCAG contrast for TEXT nodes against the nearest ancestor background */
  contrast?: SimplifiedContrast;
}

/** A coherent simplified subtree fetched from Figma for a focused inventory.
 * The root is normally a SECTION or FRAME. `truncated` is loss accounting: an
 * inventory built from a partial scope must never claim complete coverage. */
export interface EvidenceScope {
  id: string;
  name: string;
  nodes: SimplifiedNode[];
  truncated?: number;
  /** REST depth omitted descendants; this scope is not a complete subtree. */
  depthLimited?: boolean;
}

/**
 * Repeated styling hoisted out of the node list so identical fills/tokens are
 * stored once and referenced by key. On a multi-frame page the same fill set or
 * token map recurs across thousands of nodes; inlining them is the dominant cost
 * of a whole-page read. Nodes carry fillsRef / tokensRef into these tables.
 */
export interface SimplifiedStroke {
  hex: string;
  weight: number;
  bound: boolean;
  styled: boolean;
}

export interface SimplifiedEffect {
  type: string;
  radius?: number;
  hex?: string;
}

export interface SimplifiedFont {
  family?: string;
  size?: number;
  weight?: number;
  lineHeight?: number;
}

export interface GlobalVars {
  fills: Record<string, SimplifiedFill[]>;
  tokens: Record<string, Record<string, string>>;
  strokes: Record<string, SimplifiedStroke[]>;
  effects: Record<string, SimplifiedEffect[]>;
  fonts: Record<string, SimplifiedFont>;
}

export interface ReadSummary {
  nodeCount: number;
  textCount: number;
  hardcodedColorCount: number;
  variablesResolved: boolean;
  contrastChecked: number;
  contrastFailures: number;
  /** distinct fill sets / token maps / stroke sets / effect sets / fonts hoisted into globalVars */
  fillDefs?: number;
  tokenDefs?: number;
  strokeDefs?: number;
  effectDefs?: number;
  fontDefs?: number;
  /** nodes inside instances that carry designer overrides — authored critique surface */
  overriddenNodes?: number;
  /** nodes not emitted because the maxNodes cap was hit (0 = full coverage) */
  truncated?: number;
  /** nodes flagged looseObject (outside any frame) — excluded from critique */
  looseObjects?: number;
  /** nodes carrying Design Mode annotations (designer intent — read before flagging) */
  annotated?: number;
  /** INSTANCE nodes whose component library is on the excluded list */
  excludedComponents?: number;
}

/** One frame ("screen") on a page — the unit a critique fans out over. Frames
 * inside sections are surfaced individually with `section` attribution. */
export interface FrameSummary {
  id: string;
  name: string;
  type: string;
  box?: FigmaBox;
  /** direct child count — a cheap complexity signal for triage/dedup */
  childCount: number;
  /** nearest enclosing section, when the frame lives inside one (nested
   * sections join names with " / ") */
  section?: { id: string; name: string };
}

/** A section on a page — a named grouping of frames, used to scope a review to
 * one area of the canvas ("the code editor part"). */
export interface SectionSummary {
  id: string;
  name: string;
  box?: FigmaBox;
  /** renderable frames anywhere under this section (nested sections included) */
  frameCount: number;
}
