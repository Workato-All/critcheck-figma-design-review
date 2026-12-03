import test from "node:test";
import assert from "node:assert/strict";
import { normalizeFigmaNodeId, parseFigmaUrl } from "./url.js";

test("normalizes URL-form ids passed outside URL parsing", () => {
  assert.equal(normalizeFigmaNodeId("12-34"), "12:34");
  assert.equal(normalizeFigmaNodeId("I107-848;107-900"), "I107:848;107:900");
  assert.equal(normalizeFigmaNodeId("12:34"), "12:34");
});

test("parses a /design/ URL and converts node-id dash form to colon form", () => {
  const { fileKey, nodeId } = parseFigmaUrl(
    "https://www.figma.com/design/ABC123def/My-File?node-id=12-34&t=xyz",
  );
  assert.equal(fileKey, "ABC123def");
  assert.equal(nodeId, "12:34");
});

test("parses /file/ and /board/ URLs", () => {
  assert.equal(parseFigmaUrl("https://figma.com/file/KEY1/Name").fileKey, "KEY1");
  assert.equal(parseFigmaUrl("https://figma.com/board/KEY2/Name").fileKey, "KEY2");
});

test("nodeId is undefined when the URL has no node-id", () => {
  assert.equal(parseFigmaUrl("https://figma.com/design/KEY/Name").nodeId, undefined);
});

test("parses /proto/ (prototype) URLs — designers share these constantly", () => {
  const { fileKey, nodeId } = parseFigmaUrl(
    "https://www.figma.com/proto/KEY3/Flow?node-id=12-34&scaling=min-zoom",
  );
  assert.equal(fileKey, "KEY3");
  assert.equal(nodeId, "12:34");
});

test("a branch URL resolves to the BRANCH key, not the main file's", () => {
  const { fileKey } = parseFigmaUrl(
    "https://www.figma.com/design/MAINKEY/Name/branch/BRANCHKEY/Name",
  );
  assert.equal(fileKey, "BRANCHKEY");
});

test("instance-internal node ids keep their semicolons through dash conversion", () => {
  const { nodeId } = parseFigmaUrl(
    "https://www.figma.com/design/KEY/Name?node-id=I107-848%3B107-900",
  );
  assert.equal(nodeId, "I107:848;107:900");
});

test("throws on a non-Figma path (no file key)", () => {
  assert.throws(() => parseFigmaUrl("https://figma.com/community/files"));
});

test("throws on an unparseable URL", () => {
  assert.throws(() => parseFigmaUrl("not a url"));
});

test("rejects lookalike hosts, non-HTTPS URLs, credentials and nested fake paths", () => {
  for (const url of [
    "https://figma.com.attacker.invalid/design/KEY/Name",
    "https://attacker.invalid/figma.com/design/KEY/Name",
    "http://figma.com/design/KEY/Name",
    "https://user:pass@figma.com/design/KEY/Name",
    "https://figma.com:8443/design/KEY/Name",
    "https://figma.com/nested/design/KEY/Name",
    "https://figma.com/design/KEY/Name/branch/",
  ]) assert.throws(() => parseFigmaUrl(url));
});
