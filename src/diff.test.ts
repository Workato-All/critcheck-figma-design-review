import test from "node:test";
import assert from "node:assert/strict";
import { snapshotPage, diffPages } from "./diff.js";
import type { FigmaNode } from "./types.js";

const frame = (id: string, name: string, x: number, children: FigmaNode[] = []): FigmaNode => ({
  id,
  name,
  type: "FRAME",
  absoluteBoundingBox: { x, y: 0, width: 400, height: 800 },
  children,
});

const text = (id: string, chars: string, x: number, y: number): FigmaNode => ({
  id,
  name: "label",
  type: "TEXT",
  characters: chars,
  absoluteBoundingBox: { x, y, width: 100, height: 20 },
  fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 } }],
});

const canvas = (children: FigmaNode[]): FigmaNode => ({
  id: "0:1",
  name: "Page 1",
  type: "CANVAS",
  children,
});

function fixture() {
  const base = canvas([
    frame("1:1", "Screen A", 0, [text("1:10", "Save changes", 20, 30)]),
    frame("2:1", "Screen B", 500, [text("2:10", "Cancel", 520, 30)]),
    frame("3:1", "Screen C", 1000, [text("3:10", "Old", 1020, 30)]),
  ]);
  // Screen A: text edited + moved 10px within the frame, and the frame itself
  // dragged 2000px across the canvas (must NOT count as a change for children).
  // Screen B: untouched but also dragged. Screen C: deleted. Screen D: new,
  // with two children — only the frame itself should be reported as added.
  const cur = canvas([
    frame("1:1", "Screen A", 2000, [text("1:10", "Save", 2030, 30)]),
    frame("2:1", "Screen B", 2500, [text("2:10", "Cancel", 2520, 30)]),
    frame("4:1", "Screen D", 3000, [text("4:10", "Brand new", 3020, 30), text("4:11", "Also new", 3020, 60)]),
  ]);
  return diffPages(snapshotPage(base), snapshotPage(cur));
}

test("frame rollup classifies added / removed / modified / unchanged", () => {
  const diff = fixture();
  const status = (id: string) => diff.frames.find((f) => f.id === id)?.status;
  assert.equal(status("1:1"), "modified");
  assert.equal(status("2:1"), "unchanged"); // canvas drag alone is not a change
  assert.equal(status("3:1"), "removed");
  assert.equal(status("4:1"), "added");
});

test("modified node carries text and frame-relative box changes", () => {
  const diff = fixture();
  const mod = diff.modified.find((e) => e.id === "1:10");
  assert.ok(mod?.changes?.text, "text change captured");
  assert.equal((mod!.changes!.text as { to: string }).to, "Save");
  assert.ok(mod!.changes!.box, "10px in-frame move captured");
  assert.equal(mod!.frameId, "1:1");
});

test("only the topmost node of a new/deleted subtree is reported", () => {
  const diff = fixture();
  assert.deepEqual(diff.added.map((e) => e.id), ["4:1"]);
  assert.deepEqual(diff.removed.map((e) => e.id), ["3:1"]);
});

test("maxChanges caps lists and counts overflow in summary.truncated", () => {
  const base = canvas([frame("1:1", "A", 0, [])]);
  const cur = canvas([
    frame("1:1", "A", 0, Array.from({ length: 5 }, (_, i) => text(`1:${i + 10}`, `t${i}`, 20, 30 + i * 20))),
  ]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur), 2);
  assert.equal(diff.added.length, 2);
  assert.equal(diff.summary.nodesAdded, 5);
  assert.equal(diff.summary.truncated, 3);
});

test("a page that did not exist at the baseline diffs as all-added", () => {
  const empty = canvas([]);
  const cur = canvas([frame("1:1", "A", 0, [text("1:10", "hi", 20, 30)])]);
  const diff = diffPages(snapshotPage(empty), snapshotPage(cur));
  assert.equal(diff.summary.framesAdded, 1);
  assert.equal(diff.summary.nodesRemoved, 0);
});

test("visibility flip is reported as a modification, not add/remove", () => {
  const base = canvas([frame("1:1", "A", 0, [{ ...text("1:10", "hi", 20, 30), visible: false }])]);
  const cur = canvas([frame("1:1", "A", 0, [text("1:10", "hi", 20, 30)])]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  const mod = diff.modified.find((e) => e.id === "1:10");
  assert.ok(mod?.changes?.visible);
  assert.equal(diff.summary.nodesAdded, 0);
});

const section = (id: string, name: string, x: number, children: FigmaNode[]): FigmaNode => ({
  id,
  name,
  type: "SECTION",
  absoluteBoundingBox: { x, y: 0, width: 20000, height: 7000 },
  children,
});

test("sections are transparent: moving a frame within a section is not a change", () => {
  const base = canvas([section("s1", "Area", 0, [frame("1:1", "Screen A", 100, [text("1:10", "Save", 120, 30)])])]);
  // Frame dragged 3000px within the section; nothing else touched.
  const cur = canvas([section("s1", "Area", 0, [frame("1:1", "Screen A", 3100, [text("1:10", "Save", 3120, 30)])])]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  assert.equal(diff.modified.length, 0, "no spurious geometry changes");
  assert.equal(diff.frames.find((f) => f.id === "1:1")?.status, "unchanged");
});

test("diff rolls changes up to the real frame inside a section, not the section", () => {
  const base = canvas([section("s1", "Area", 0, [frame("1:1", "Screen A", 100, [text("1:10", "Save", 120, 30)])])]);
  const cur = canvas([section("s1", "Area", 0, [frame("1:1", "Screen A", 100, [text("1:10", "Save changes", 120, 30)])])]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  const frameIds = diff.frames.map((f) => f.id);
  assert.ok(frameIds.includes("1:1"), "the real frame is the rollup unit");
  assert.ok(!frameIds.includes("s1"), "the section is not a frame");
  assert.equal(diff.frames.find((f) => f.id === "1:1")?.status, "modified");
  assert.equal(diff.modified.find((e) => e.id === "1:10")?.frameId, "1:1");
});

test("a section rename still surfaces as a modification", () => {
  const base = canvas([section("s1", "Old name", 0, [frame("1:1", "Screen A", 100)])]);
  const cur = canvas([section("s1", "New name", 0, [frame("1:1", "Screen A", 100)])]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  const mod = diff.modified.find((e) => e.id === "s1");
  assert.ok(mod?.changes?.name, "rename captured");
});

// --- v0.9.0 diff-noise regressions (Phase 4) ---

test("moving a frame INTO a section is canvas housekeeping, not a change", () => {
  const base = canvas([frame("1:1", "Screen A", 0, [text("1:10", "Save", 20, 30)])]);
  const cur = canvas([
    section("s1", "Area", 0, [frame("1:1", "Screen A", 100, [text("1:10", "Save", 120, 30)])]),
  ]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  assert.ok(!diff.modified.find((e) => e.id === "1:1"), "no reparent noise");
  assert.equal(diff.frames.find((f) => f.id === "1:1")?.status, "unchanged");
});

test("resizing a section is not a modification", () => {
  const base = canvas([section("s1", "Area", 0, [frame("1:1", "A", 100)])]);
  const cur = canvas([
    { ...section("s1", "Area", 0, [frame("1:1", "A", 100)]), absoluteBoundingBox: { x: 0, y: 0, width: 30000, height: 9000 } },
  ]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  assert.equal(diff.modified.length, 0);
});

test("a node moved BETWEEN frames is still a real reparent", () => {
  const base = canvas([
    frame("1:1", "A", 0, [text("1:10", "Save", 20, 30)]),
    frame("2:1", "B", 500, []),
  ]);
  const cur = canvas([
    frame("1:1", "A", 0, []),
    frame("2:1", "B", 500, [text("1:10", "Save", 520, 30)]),
  ]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  assert.ok(diff.modified.find((e) => e.id === "1:10")?.changes?.reparented);
});

test("edits on a node hidden in BOTH versions are flagged and don't mark the frame modified", () => {
  const hiddenText = (chars: string): FigmaNode => ({ ...text("1:10", chars, 20, 30), visible: false });
  const base = canvas([frame("1:1", "A", 0, [hiddenText("old")])]);
  const cur = canvas([frame("1:1", "A", 0, [hiddenText("new")])]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  const mod = diff.modified.find((e) => e.id === "1:10");
  assert.equal(mod?.hidden, true);
  assert.equal(diff.frames.find((f) => f.id === "1:1")?.status, "unchanged");
  assert.equal(diff.summary.hiddenChanges, 1);
});

test("editing a loose working note doesn't create a fake modified frame", () => {
  const note = (chars: string): FigmaNode => ({
    id: "9:1", name: "todo", type: "TEXT", characters: chars,
    absoluteBoundingBox: { x: 5000, y: 0, width: 100, height: 20 },
  });
  const base = canvas([frame("1:1", "A", 0), note("check with PM")]);
  const cur = canvas([frame("1:1", "A", 0), note("checked ✓")]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  assert.ok(!diff.frames.find((f) => f.id === "9:1"), "a stray text is not a frame");
  const mod = diff.modified.find((e) => e.id === "9:1");
  assert.equal(mod?.loose, true);
  assert.equal(diff.summary.looseChanges, 1);
  assert.equal(diff.frames.find((f) => f.id === "1:1")?.status, "unchanged");
});

test("a new frame inside a NEW section gets its own added entry (anchorable)", () => {
  const base = canvas([]);
  const cur = canvas([section("s1", "New area", 0, [frame("1:1", "New screen", 100, [text("1:10", "hi", 120, 30)])])]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  const addedIds = diff.added.map((e) => e.id);
  assert.ok(addedIds.includes("1:1"), "the frame is individually addressable");
  assert.ok(!addedIds.includes("1:10"), "its children still collapse into it");
  assert.equal(diff.frames.find((f) => f.id === "1:1")?.status, "added");
});

// --- v0.9.0 new change kinds (Phase 5) ---

test("typography, stroke, radius, effect, opacity, and gradient-swap changes are detected", () => {
  const styledText = (font: { fontSize: number; fontWeight: number; fontFamily: string }): FigmaNode => ({
    ...text("1:10", "Title", 20, 30),
    style: font,
  });
  const card = (over: Partial<FigmaNode>): FigmaNode => ({
    id: "1:20", name: "Card", type: "RECTANGLE",
    absoluteBoundingBox: { x: 20, y: 100, width: 200, height: 100 },
    ...over,
  });
  const base = canvas([
    frame("1:1", "A", 0, [
      styledText({ fontSize: 16, fontWeight: 400, fontFamily: "Inter" }),
      card({
        cornerRadius: 8,
        strokes: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 } }],
        strokeWeight: 1,
        effects: [{ type: "DROP_SHADOW", radius: 4, color: { r: 0, g: 0, b: 0, a: 0.2 } }],
        fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 } }],
      }),
    ]),
  ]);
  const cur = canvas([
    frame("1:1", "A", 0, [
      styledText({ fontSize: 20, fontWeight: 600, fontFamily: "Inter" }), // typography-only edit
      card({
        cornerRadius: 12, // radius drift
        strokes: [{ type: "SOLID", color: { r: 1, g: 0, b: 0, a: 1 } }], // stroke recolor
        strokeWeight: 1,
        effects: [{ type: "DROP_SHADOW", radius: 12, color: { r: 0, g: 0, b: 0, a: 0.2 } }], // shadow change
        opacity: 0.5, // layer opacity
        fills: [{ type: "GRADIENT_LINEAR" }], // solid → gradient swap
      }),
    ]),
  ]);
  const diff = diffPages(snapshotPage(base), snapshotPage(cur));
  const textMod = diff.modified.find((e) => e.id === "1:10");
  assert.ok(textMod?.changes?.font, "typography-only edits are no longer invisible");
  const cardMod = diff.modified.find((e) => e.id === "1:20");
  assert.ok(cardMod?.changes?.radius);
  assert.ok(cardMod?.changes?.stroke);
  assert.ok(cardMod?.changes?.effect);
  assert.ok(cardMod?.changes?.opacity);
  assert.ok(cardMod?.changes?.fills, "gradient swap surfaces via paint type");
  assert.equal(diff.frames.find((f) => f.id === "1:1")?.status, "modified");
});
