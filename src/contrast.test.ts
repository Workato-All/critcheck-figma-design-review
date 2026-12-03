import test from "node:test";
import assert from "node:assert/strict";
import { compositeOver, contrastRatio, isLargeText, passesAA } from "./contrast.js";

const black = { r: 0, g: 0, b: 0 };
const white = { r: 1, g: 1, b: 1 };

test("black on white is the maximal 21:1 ratio (order-independent)", () => {
  assert.equal(Math.round(contrastRatio(black, white)), 21);
  assert.equal(Math.round(contrastRatio(white, black)), 21);
});

test("identical colors are 1:1", () => {
  assert.equal(contrastRatio(white, white), 1);
});

test("isLargeText follows the WCAG thresholds", () => {
  assert.equal(isLargeText(24), true); // >= 24px
  assert.equal(isLargeText(18.66, 700), true); // >= 18.66px and bold
  assert.equal(isLargeText(18.66, 400), false); // big enough only if bold
  assert.equal(isLargeText(16, 700), false); // bold but too small
  assert.equal(isLargeText(undefined), false);
});

test("passesAA uses 3:1 for large text and 4.5:1 otherwise", () => {
  assert.equal(passesAA(3, true), true);
  assert.equal(passesAA(3, false), false);
  assert.equal(passesAA(4.5, false), true);
  assert.equal(passesAA(4.49, false), false);
});

test("compositeOver blends a translucent fg over a bg and clamps alpha", () => {
  assert.deepEqual(compositeOver(black, 0.5, white), { r: 0.5, g: 0.5, b: 0.5 });
  assert.deepEqual(compositeOver(black, 1, white), { r: 0, g: 0, b: 0 }); // opaque fg wins
  assert.deepEqual(compositeOver(black, 0, white), { r: 1, g: 1, b: 1 }); // fully transparent → bg
  assert.deepEqual(compositeOver(black, 2, white), { r: 0, g: 0, b: 0 }); // alpha clamps to 1
});
