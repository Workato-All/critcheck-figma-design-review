import test from "node:test";
import assert from "node:assert/strict";
import {
  findNode,
  findPath,
  hydrateSectionChildren,
  listFrames,
  listSections,
  simplifyPage,
  UNRESOLVED_TOKEN,
} from "./simplify.js";
import type { FigmaNode, ResolveContext } from "./types.js";

const ctx: ResolveContext = { styles: {}, variables: {}, components: {} };
const solidRed = { type: "SOLID", visible: true, color: { r: 1, g: 0, b: 0, a: 1 } };

test("repeated fills are hoisted into globalVars and shared by reference", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    fills: [solidRed],
    children: [
      { id: "0:2", name: "A", type: "RECTANGLE", fills: [solidRed] },
      { id: "0:3", name: "B", type: "RECTANGLE", fills: [solidRed] },
    ],
  };
  const { nodes, globalVars, summary } = simplifyPage(root, {}, ctx);
  assert.equal(summary.fillDefs, 1, "three identical fills should dedup to one def");
  assert.equal(Object.keys(globalVars.fills).length, 1);
  assert.equal(nodes[0].fillsRef, nodes[1].fillsRef);
  assert.ok(nodes[0].fillsRef && globalVars.fills[nodes[0].fillsRef]);
  assert.equal(summary.hardcodedColorCount, 3, "unbound solid fills are flagged hardcoded");
});

test("repeated token maps dedup via tokensRef", () => {
  const ctxV: ResolveContext = {
    styles: {},
    variables: { "VariableID:1": { name: "color/bg-surface" } },
    components: {},
  };
  const alias = [{ type: "VARIABLE_ALIAS", id: "VariableID:1" }];
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    children: [
      { id: "0:2", name: "A", type: "RECTANGLE", boundVariables: { fills: alias } },
      { id: "0:3", name: "B", type: "RECTANGLE", boundVariables: { fills: alias } },
    ],
  };
  const { nodes, globalVars, summary } = simplifyPage(root, {}, ctxV);
  assert.equal(summary.tokenDefs, 1);
  const a = nodes.find((n) => n.id === "0:2");
  const b = nodes.find((n) => n.id === "0:3");
  assert.ok(a?.tokensRef && a.tokensRef === b?.tokensRef);
  assert.deepEqual(globalVars.tokens[a!.tokensRef!], { fills: "color/bg-surface" });
});

test("a bound variable with no resolvable name degrades to a placeholder, not dropped", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    children: [
      {
        id: "0:2",
        name: "A",
        type: "RECTANGLE",
        // alias id is NOT in ctx.variables (simulates a subscribed library token)
        boundVariables: { fills: [{ type: "VARIABLE_ALIAS", id: "VariableID:remote" }] },
      },
    ],
  };
  const { nodes, globalVars } = simplifyPage(root, {}, ctx);
  const a = nodes.find((n) => n.id === "0:2");
  assert.ok(a?.tokensRef, "binding is kept even when the name can't resolve");
  assert.deepEqual(globalVars.tokens[a!.tokensRef!], { fills: UNRESOLVED_TOKEN });
});

test("translucent backgrounds are composited before contrast is measured", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    fills: [{ type: "SOLID", visible: true, color: { r: 1, g: 1, b: 1, a: 1 } }], // opaque white
    children: [
      {
        id: "0:2",
        name: "Overlay",
        type: "RECTANGLE",
        fills: [{ type: "SOLID", visible: true, opacity: 0.5, color: { r: 0, g: 0, b: 0, a: 1 } }],
        children: [
          {
            id: "0:3",
            name: "Label",
            type: "TEXT",
            characters: "hi",
            style: { fontSize: 16 },
            fills: [{ type: "SOLID", visible: true, color: { r: 0, g: 0, b: 0, a: 1 } }],
          },
        ],
      },
    ],
  };
  const { nodes } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "0:3");
  // 50% black over white = mid-grey #808080, not pure black — the point of compositing.
  assert.equal(label?.contrast?.against, "#808080");
});

test("contrast over a gradient/image backdrop is low-confidence and not counted as a failure", () => {
  const whiteText = { type: "SOLID", visible: true, color: { r: 1, g: 1, b: 1, a: 1 } };
  const root: FigmaNode = {
    id: "0:1",
    name: "Page",
    type: "FRAME",
    fills: [{ type: "SOLID", visible: true, color: { r: 1, g: 1, b: 1, a: 1 } }], // opaque white page
    children: [
      {
        id: "0:2",
        name: "Hero",
        type: "FRAME",
        fills: [{ type: "IMAGE", visible: true }], // photo backdrop — no solid color the walk can see
        children: [
          { id: "0:3", name: "onImage", type: "TEXT", characters: "hi", style: { fontSize: 16 }, fills: [whiteText] },
        ],
      },
      {
        id: "0:4",
        name: "Card",
        type: "FRAME",
        fills: [{ type: "SOLID", visible: true, color: { r: 0.8, g: 0.8, b: 0.8, a: 1 } }], // opaque light grey
        children: [
          { id: "0:5", name: "onCard", type: "TEXT", characters: "hi", style: { fontSize: 16 }, fills: [whiteText] },
        ],
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  const onImage = nodes.find((n) => n.id === "0:3");
  const onCard = nodes.find((n) => n.id === "0:5");

  // Text over the image inherits the page white only because the image fill is
  // invisible to the walk — so its contrast must be flagged untrustworthy.
  assert.equal(onImage?.contrast?.bgConfident, false);
  // Text on the opaque grey card has a trustworthy backdrop.
  assert.equal(onCard?.contrast?.bgConfident, true);
  assert.equal(onCard?.contrast?.passesAA, false, "white on light grey clearly fails AA");
  // Only the confident failure is counted; the image-backdrop one is suppressed.
  assert.equal(summary.contrastFailures, 1);
});

test("vector subtrees are collapsed by default and kept when disabled", () => {
  const icon: FigmaNode = {
    id: "0:1",
    name: "Icon",
    type: "VECTOR",
    children: [{ id: "0:2", name: "path", type: "VECTOR" }],
  };
  assert.equal(simplifyPage(icon, {}, ctx).nodes.length, 1, "child path dropped");
  assert.equal(
    simplifyPage(icon, { collapseVectors: false }, ctx).nodes.length,
    2,
    "child path kept when collapse disabled",
  );
});

test("maxNodes caps emitted nodes and counts the rest as truncated", () => {
  const root: FigmaNode = {
    id: "r",
    name: "r",
    type: "FRAME",
    children: Array.from({ length: 10 }, (_, i) => ({
      id: `n${i}`,
      name: `n${i}`,
      type: "RECTANGLE",
    })),
  };
  const { nodes, summary } = simplifyPage(root, { maxNodes: 5 }, ctx);
  assert.equal(nodes.length, 5);
  assert.equal(summary.nodeCount, 5);
  assert.equal(summary.truncated, 6, "root + 10 children = 11; 5 emitted, 6 dropped");
});

test("hidden nodes are skipped unless includeHidden", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    children: [{ id: "0:2", name: "Hidden", type: "RECTANGLE", visible: false }],
  };
  assert.equal(simplifyPage(root, {}, ctx).nodes.length, 1);
  assert.equal(simplifyPage(root, { includeHidden: true }, ctx).nodes.length, 2);
});

test("listFrames returns only renderable top-level frames with child counts", () => {
  const canvas: FigmaNode = {
    id: "c",
    name: "Page",
    type: "CANVAS",
    children: [
      {
        id: "f1",
        name: "Screen 1",
        type: "FRAME",
        absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 200 },
        children: [
          { id: "x", name: "x", type: "TEXT" },
          { id: "y", name: "y", type: "TEXT" },
        ],
      },
      { id: "t", name: "stray label", type: "TEXT" },
      { id: "f2", name: "Comp", type: "COMPONENT", children: [{ id: "z", name: "z", type: "TEXT" }] },
    ],
  };
  const frames = listFrames(canvas);
  assert.equal(frames.length, 2, "TEXT node excluded");
  assert.deepEqual(
    frames.map((f) => [f.id, f.childCount]),
    [
      ["f1", 2],
      ["f2", 1],
    ],
  );
});

const sectionedCanvas = (): FigmaNode => ({
  id: "c",
  name: "Core flows",
  type: "CANVAS",
  children: [
    {
      id: "s1",
      name: "Creating an MCP server",
      type: "SECTION",
      absoluteBoundingBox: { x: 0, y: 0, width: 20000, height: 7000 },
      children: [
        { id: "f1", name: "Step 1", type: "FRAME", children: [{ id: "t1", name: "t", type: "TEXT" }] },
        { id: "f2", name: "Step 2", type: "FRAME" },
        {
          id: "s2",
          name: "Error states",
          type: "SECTION",
          children: [{ id: "f3", name: "Timeout", type: "FRAME" }],
        },
      ],
    },
    { id: "f4", name: "Loose screen", type: "FRAME" },
    { id: "s3", name: "Unhydrated", type: "SECTION" }, // children not loaded
  ],
});

test("listFrames flattens sections into their frames with section attribution", () => {
  const frames = listFrames(sectionedCanvas());
  assert.deepEqual(
    frames.map((f) => [f.id, f.section?.name ?? null]),
    [
      ["f1", "Creating an MCP server"],
      ["f2", "Creating an MCP server"],
      ["f3", "Creating an MCP server / Error states"],
      ["f4", null],
      ["s3", null], // un-hydrated section falls back to a frame entry
    ],
  );
  assert.equal(frames.find((f) => f.id === "f1")?.childCount, 1, "frame childCount survives");
  assert.equal(frames.find((f) => f.id === "f3")?.section?.id, "s2", "nearest section wins");
});

test("listSections reports nested sections with path names and deep frame counts", () => {
  const sections = listSections(sectionedCanvas());
  assert.deepEqual(
    sections.map((s) => [s.id, s.name, s.frameCount]),
    [
      ["s1", "Creating an MCP server", 3], // f1, f2 + f3 through the nested section
      ["s2", "Creating an MCP server / Error states", 1],
      ["s3", "Unhydrated", 0],
    ],
  );
});

test("hydrateSectionChildren grafts getNodes subtrees onto shallow sections", () => {
  const shallow: FigmaNode = {
    id: "c",
    name: "Page",
    type: "CANVAS",
    children: [{ id: "s1", name: "Area", type: "SECTION" }], // depth-capped read: no children
  };
  const fetched: FigmaNode = {
    id: "s1",
    name: "Area",
    type: "SECTION",
    children: [{ id: "f1", name: "Screen", type: "FRAME" }],
  };
  hydrateSectionChildren(shallow, { s1: fetched });
  const frames = listFrames(shallow);
  assert.deepEqual(
    frames.map((f) => [f.id, f.section?.id]),
    [["f1", "s1"]],
  );
  assert.equal(findNode(shallow, "f1")?.name, "Screen");
});

test("a SECTION's own styling is suppressed — no fills, no hardcoded flag", () => {
  const root: FigmaNode = {
    id: "c",
    name: "Page",
    type: "CANVAS",
    children: [
      {
        id: "s1",
        name: "Area",
        type: "SECTION",
        fills: [solidRed], // hardcoded fill on the section — canvas organization, not design
        children: [{ id: "f1", name: "Screen", type: "FRAME", fills: [solidRed] }],
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  const section = nodes.find((n) => n.id === "s1");
  assert.ok(!section?.fillsRef, "section fill not reported");
  assert.ok(!section?.hardcodedColor, "section hardcoded fill not flagged");
  assert.ok(nodes.find((n) => n.id === "f1")?.fillsRef, "frame fill still reported");
  assert.equal(summary.hardcodedColorCount, 1, "only the frame's fill counts");
});

test("objects outside any frame are flagged looseObject", () => {
  const root: FigmaNode = {
    id: "c",
    name: "Page",
    type: "CANVAS",
    children: [
      { id: "t1", name: "stray note", type: "TEXT", characters: "TODO: fix this" },
      {
        id: "s1",
        name: "Area",
        type: "SECTION",
        children: [
          { id: "t2", name: "section note", type: "TEXT", characters: "see arrow" },
          {
            id: "f1",
            name: "Screen",
            type: "FRAME",
            children: [{ id: "t3", name: "label", type: "TEXT", characters: "Save" }],
          },
        ],
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  assert.equal(nodes.find((n) => n.id === "t1")?.looseObject, true, "canvas-level text is loose");
  assert.equal(nodes.find((n) => n.id === "t2")?.looseObject, true, "in a section but outside its frames is loose");
  assert.ok(!nodes.find((n) => n.id === "t3")?.looseObject, "text inside a frame is design");
  assert.ok(!nodes.find((n) => n.id === "f1")?.looseObject, "frames are never loose");
  assert.ok(!nodes.find((n) => n.id === "s1")?.looseObject, "sections are never loose");
  assert.equal(summary.looseObjects, 2);
});

test("Design Mode annotation labels pass through; property-only annotations are skipped", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    children: [
      {
        id: "0:2",
        name: "Input",
        type: "TEXT",
        characters: "Search…",
        annotations: [
          { label: "Placeholder text is defined here: 'Search assets by name'" },
          { properties: [{ type: "width" }] }, // pinned property, no intent text
        ],
      },
      { id: "0:3", name: "Plain", type: "TEXT", characters: "Save" },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  const input = nodes.find((n) => n.id === "0:2");
  assert.deepEqual(input?.annotations, ["Placeholder text is defined here: 'Search assets by name'"]);
  assert.ok(!nodes.find((n) => n.id === "0:3")?.annotations, "unannotated node stays clean");
  assert.equal(summary.annotated, 1);
});

test("instance descendants are marked inInstance; component name/remote resolve", () => {
  const ctxC: ResolveContext = {
    styles: {},
    variables: {},
    components: { "comp:1": { name: "Button/Primary", remote: true } },
  };
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    children: [
      {
        id: "0:2",
        name: "Button",
        type: "INSTANCE",
        componentId: "comp:1",
        children: [{ id: "0:3", name: "Label", type: "TEXT", characters: "Save" }],
      },
      { id: "0:4", name: "Authored", type: "RECTANGLE" },
    ],
  };
  const { nodes } = simplifyPage(root, {}, ctxC);
  const instance = nodes.find((n) => n.id === "0:2");
  assert.equal(instance?.component?.name, "Button/Primary");
  assert.equal(instance?.component?.remote, true);
  assert.ok(!instance?.inInstance, "the instance itself is authored placement, not internals");
  assert.equal(nodes.find((n) => n.id === "0:3")?.inInstance, true, "internals are flagged");
  assert.ok(!nodes.find((n) => n.id === "0:4")?.inInstance, "sibling untouched");
});

// --- v0.8.1 contrast-precision regressions ---

const opaque = (r: number, g: number, b: number) => ({
  type: "SOLID",
  visible: true,
  color: { r, g, b, a: 1 },
});

test("multi-fill backgrounds use the TOPMOST solid (fills are bottom-to-top)", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    // white base UNDER a dark tint — the dark paint is what's actually seen
    fills: [opaque(1, 1, 1), opaque(0.1, 0.1, 0.1)],
    children: [
      {
        id: "0:2",
        name: "Label",
        type: "TEXT",
        characters: "hi",
        style: { fontSize: 16 },
        fills: [opaque(1, 1, 1)], // white text — fine on dark, invisible on white
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "0:2");
  assert.equal(label?.contrast?.against, "#1A1A1A", "measured against the top paint, not the base");
  assert.equal(label?.contrast?.passesAA, true);
  assert.equal(summary.contrastFailures, 0);
});

test("a gradient painted ABOVE the solid makes the background low-confidence", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    fills: [opaque(1, 1, 1), { type: "GRADIENT_LINEAR", visible: true }],
    children: [
      {
        id: "0:2",
        name: "Label",
        type: "TEXT",
        characters: "hi",
        style: { fontSize: 16 },
        fills: [opaque(1, 1, 1)],
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "0:2");
  assert.equal(label?.contrast?.bgConfident, false);
  assert.equal(summary.contrastFailures, 0, "low-confidence 'failures' are not counted");
});

test("layer opacity on a background is composited like paint opacity", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    fills: [opaque(1, 1, 1)], // opaque white
    children: [
      {
        id: "0:2",
        name: "Overlay",
        type: "RECTANGLE",
        opacity: 0.5, // LAYER opacity — was ignored, treating this as solid black
        fills: [opaque(0, 0, 0)],
        children: [
          {
            id: "0:3",
            name: "Label",
            type: "TEXT",
            characters: "hi",
            style: { fontSize: 16 },
            fills: [opaque(0, 0, 0)],
          },
        ],
      },
    ],
  };
  const { nodes } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "0:3");
  assert.equal(label?.contrast?.against, "#808080", "50% layer opacity over white = mid-grey");
});

test("layer opacity on the TEXT itself weakens its effective color", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    fills: [opaque(1, 1, 1)],
    children: [
      {
        id: "0:2",
        name: "Faded",
        type: "TEXT",
        characters: "hi",
        style: { fontSize: 16 },
        opacity: 0.5, // faded label — rendered grey, not black
        fills: [opaque(0, 0, 0)],
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "0:2");
  assert.ok(label?.contrast, "contrast still measured");
  assert.ok(label!.contrast!.ratio < 4.5, "50% black on white is ~4:1, not 21:1");
  assert.equal(label?.contrast?.passesAA, false);
  assert.equal(summary.contrastFailures, 1, "a real confident failure — faded text genuinely fails");
});

test("a painted SIBLING behind the text demotes confidence (card/plate false positive)", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    fills: [opaque(1, 1, 1)], // white frame
    absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 300 },
    children: [
      {
        id: "0:2",
        name: "Card",
        type: "RECTANGLE",
        fills: [opaque(0.1, 0.1, 0.1)], // dark plate drawn as a sibling
        absoluteBoundingBox: { x: 20, y: 20, width: 200, height: 100 },
      },
      {
        id: "0:3",
        name: "Label",
        type: "TEXT",
        characters: "hi",
        style: { fontSize: 16 },
        fills: [opaque(1, 1, 1)], // white text sitting ON the card
        absoluteBoundingBox: { x: 40, y: 50, width: 100, height: 20 },
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "0:3");
  assert.equal(label?.contrast?.bgConfident, false, "ancestor bg may be wrong — sibling backdrop");
  assert.equal(summary.contrastFailures, 0, "white-on-white 'failure' must not be counted");
});

test("a painted sibling that does NOT overlap the text leaves confidence intact", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    fills: [opaque(1, 1, 1)],
    absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 300 },
    children: [
      {
        id: "0:2",
        name: "Icon",
        type: "RECTANGLE",
        fills: [opaque(0.1, 0.1, 0.1)],
        absoluteBoundingBox: { x: 0, y: 0, width: 24, height: 24 }, // next to, not under
      },
      {
        id: "0:3",
        name: "Label",
        type: "TEXT",
        characters: "hi",
        style: { fontSize: 16 },
        fills: [opaque(0, 0, 0)], // black on white — a genuine pass
        absoluteBoundingBox: { x: 40, y: 0, width: 100, height: 20 },
      },
    ],
  };
  const { nodes } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "0:3");
  assert.equal(label?.contrast?.bgConfident, true);
  assert.equal(label?.contrast?.passesAA, true);
});

test("a sibling GROUP whose painted child overlaps the text also demotes confidence", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    fills: [opaque(1, 1, 1)],
    absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 300 },
    children: [
      {
        id: "0:2",
        name: "CardGroup",
        type: "GROUP",
        absoluteBoundingBox: { x: 20, y: 20, width: 200, height: 100 },
        children: [
          {
            id: "0:4",
            name: "Plate",
            type: "RECTANGLE",
            fills: [opaque(0.1, 0.1, 0.1)],
            absoluteBoundingBox: { x: 20, y: 20, width: 200, height: 100 },
          },
        ],
      },
      {
        id: "0:3",
        name: "Label",
        type: "TEXT",
        characters: "hi",
        style: { fontSize: 16 },
        fills: [opaque(1, 1, 1)],
        absoluteBoundingBox: { x: 40, y: 50, width: 100, height: 20 },
      },
    ],
  };
  const { nodes } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "0:3");
  assert.equal(label?.contrast?.bgConfident, false);
});

test("findPath returns the ancestor chain root→node", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Page",
    type: "CANVAS",
    children: [
      {
        id: "1:1",
        name: "Frame",
        type: "FRAME",
        children: [{ id: "2:1", name: "Inner", type: "FRAME", children: [{ id: "3:1", name: "Leaf", type: "TEXT" }] }],
      },
    ],
  };
  const path = findPath(root, "3:1");
  assert.deepEqual(path?.map((n) => n.id), ["0:1", "1:1", "2:1", "3:1"]);
  assert.equal(findPath(root, "9:9"), null);
});

// --- loose canvas GROUPs (Phase 2) ---

test("a canvas-level GROUP of working notes is loose — flagged, and not listed as a frame", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Page",
    type: "CANVAS",
    children: [
      { id: "1:1", name: "Real screen", type: "FRAME", children: [] },
      {
        id: "2:1",
        name: "notes",
        type: "GROUP",
        children: [
          { id: "2:2", name: "todo", type: "TEXT", characters: "fix later" },
          { id: "2:3", name: "arrow", type: "VECTOR" },
        ],
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  assert.equal(nodes.find((n) => n.id === "2:1")?.looseObject, true, "the group itself is loose");
  assert.equal(nodes.find((n) => n.id === "2:2")?.looseObject, true, "its contents are loose");
  assert.ok(!nodes.find((n) => n.id === "1:1")?.looseObject, "real frame untouched");
  assert.equal(summary.looseObjects, 3);
  const frames = listFrames(root);
  assert.deepEqual(frames.map((f) => f.id), ["1:1"], "the notes group is not a screen");
});

test("a canvas-level GROUP that wraps a real FRAME is still design, not loose", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Page",
    type: "CANVAS",
    children: [
      {
        id: "1:1",
        name: "Wrapper",
        type: "GROUP",
        children: [{ id: "1:2", name: "Screen", type: "FRAME", children: [] }],
      },
    ],
  };
  const { nodes } = simplifyPage(root, {}, ctx);
  assert.ok(!nodes.find((n) => n.id === "1:1")?.looseObject);
  assert.ok(!nodes.find((n) => n.id === "1:2")?.looseObject);
  assert.equal(listFrames(root).length, 1, "the wrapper group stays listed");
});

// --- v0.9.0 style-property emission (Phase 5) ---

test("cornerRadius, strokes, effects, fonts, and layout are emitted (hoisted)", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    layoutMode: "VERTICAL",
    itemSpacing: 12,
    paddingTop: 16,
    paddingRight: 16,
    paddingBottom: 16,
    paddingLeft: 16,
    children: [
      {
        id: "0:2",
        name: "Card",
        type: "RECTANGLE",
        cornerRadius: 8,
        strokes: [{ type: "SOLID", visible: true, color: { r: 0.9, g: 0.9, b: 0.9, a: 1 } }],
        strokeWeight: 1,
        effects: [{ type: "DROP_SHADOW", radius: 4, color: { r: 0, g: 0, b: 0, a: 0.2 } }],
      },
      {
        id: "0:3",
        name: "Odd card",
        type: "RECTANGLE",
        rectangleCornerRadii: [8, 8, 0, 0],
      },
      {
        id: "0:4",
        name: "Title",
        type: "TEXT",
        characters: "Hello",
        style: { fontSize: 20, fontWeight: 600, fontFamily: "Inter", lineHeightPx: 28 },
      },
    ],
  };
  const { nodes, globalVars, summary } = simplifyPage(root, {}, ctx);
  const frame = nodes.find((n) => n.id === "0:1");
  assert.deepEqual(frame?.layout, { mode: "VERTICAL", gap: 12, padding: [16, 16, 16, 16] });
  const card = nodes.find((n) => n.id === "0:2");
  assert.equal(card?.cornerRadius, 8);
  assert.ok(card?.strokesRef && globalVars.strokes[card.strokesRef]);
  assert.deepEqual(globalVars.strokes[card!.strokesRef!], [
    { hex: "#E6E6E6", weight: 1, bound: false, styled: false },
  ]);
  assert.ok(card?.effectsRef && globalVars.effects[card.effectsRef]);
  assert.equal(globalVars.effects[card!.effectsRef!][0].type, "DROP_SHADOW");
  assert.deepEqual(nodes.find((n) => n.id === "0:3")?.cornerRadius, [8, 8, 0, 0]);
  const title = nodes.find((n) => n.id === "0:4");
  assert.ok(title?.fontRef);
  assert.deepEqual(globalVars.fonts[title!.fontRef!], {
    family: "Inter",
    size: 20,
    weight: 600,
    lineHeight: 28,
  });
  assert.equal(summary.strokeDefs, 1);
  assert.equal(summary.effectDefs, 1);
  assert.equal(summary.fontDefs, 1);
});

test("instance overrides mark authored nodes overridden; pristine internals stay context", () => {
  const root: FigmaNode = {
    id: "0:1",
    name: "Frame",
    type: "FRAME",
    children: [
      {
        id: "0:2",
        name: "Button",
        type: "INSTANCE",
        componentId: "comp:1",
        overrides: [{ id: "I0:2;0:3", overriddenFields: ["characters"] }],
        children: [
          { id: "I0:2;0:3", name: "Label", type: "TEXT", characters: "Sumbit" },
          { id: "I0:2;0:4", name: "Icon", type: "VECTOR" },
        ],
      },
    ],
  };
  const { nodes, summary } = simplifyPage(root, {}, ctx);
  const label = nodes.find((n) => n.id === "I0:2;0:3");
  assert.equal(label?.overridden, true, "the designer's typo'd label IS critique surface");
  assert.deepEqual(label?.overriddenFields, ["characters"]);
  assert.equal(label?.inInstance, true);
  assert.ok(!nodes.find((n) => n.id === "I0:2;0:4")?.overridden, "pristine internals stay context");
  assert.equal(summary.overriddenNodes, 1);
});

test("truncated counts the entire unseen subtree, not just queued nodes", () => {
  // 3 top-level frames, each with a deep chain of 10 nested children.
  const chain = (prefix: string, depth: number): FigmaNode =>
    depth === 0
      ? { id: `${prefix}:leaf`, name: "leaf", type: "RECTANGLE" }
      : { id: `${prefix}:${depth}`, name: `n${depth}`, type: "FRAME", children: [chain(prefix, depth - 1)] };
  const root: FigmaNode = {
    id: "0:1",
    name: "Page",
    type: "FRAME",
    children: [chain("a", 10), chain("b", 10), chain("c", 10)],
  };
  // 34 raw nodes total (1 root + 3×11). Cap at 4 → 30 unseen.
  const { summary } = simplifyPage(root, { maxNodes: 4 }, ctx);
  assert.equal(summary.nodeCount, 4);
  assert.equal(summary.truncated, 30, "every unseen descendant is counted");
});
