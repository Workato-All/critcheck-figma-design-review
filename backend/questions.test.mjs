import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildQuestionPrompt, validateQuestionRequest } from "./questions.mjs";

const here = dirname(fileURLToPath(import.meta.url));

test("Ask about this file validates and preserves question scope", () => {
  const request = validateQuestionRequest({
    figmaUrl: "https://www.figma.com/design/abc/Test?node-id=1-2",
    question: "What happens after Save?",
    area: "the current selection",
    scopeNodeIds: ["1:2", "1:3"],
  });
  assert.equal(request.kind, "ask");
  assert.equal(request.mode, "ask_about_this_file");
  assert.equal(request.question, "What happens after Save?");
  assert.equal(request.area, "the current selection");
  assert.deepEqual(request.scopeNodeIds, ["1:2", "1:3"]);
});

test("Ask about this file rejects missing questions, invalid scope, and non-Figma URLs", () => {
  assert.throws(
    () => validateQuestionRequest({ figmaUrl: "https://example.com", question: "Hi" }),
    /doesn't look like a Figma/,
  );
  assert.throws(
    () => validateQuestionRequest({ figmaUrl: "https://figma.com/design/abc/Test" }),
    /question is required/,
  );
  assert.throws(
    () => validateQuestionRequest({
      figmaUrl: "https://figma.com/design/abc/Test",
      question: "Hi",
      scopeNodeIds: "1:2",
    }),
    /scopeNodeIds must be an array/,
  );
});

test("Ask prompt is chat-only, scoped, and routes through the dedicated skill", () => {
  const prompt = buildQuestionPrompt({
    figmaUrl: "https://www.figma.com/design/abc/Test",
    question: "Where is the timeout state?",
    area: "section A",
    scopeNodeIds: ["12:34"],
  });
  assert.match(prompt, /project skill `ask-about-this-file`/);
  assert.match(prompt, /Where is the timeout state/);
  assert.match(prompt, /section A/);
  assert.match(prompt, /Authoritative selected scope node IDs: 12:34/);
  assert.match(prompt, /chat only/);
  assert.match(prompt, /do not stage or modify annotations/);
});

test("Ask skill supports evidence-driven questions without becoming a review", async () => {
  const skill = await readFile(resolve(here, "../.claude/skills/ask-about-this-file/SKILL.md"), "utf8");
  for (const tool of [
    "figma_list_frames",
    "figma_read_page",
    "figma_read_prototype",
    "figma_screenshot",
    "figma_list_versions",
    "figma_diff",
  ]) {
    assert.ok(skill.includes(tool), `Ask skill must route ${tool}`);
  }
  assert.match(skill, /conversation, not a design review/);
  assert.match(skill, /Do not call `figma_stage_annotations`/);
});

test("backend exposes Ask outside the review-mode validator", async () => {
  const source = await readFile(resolve(here, "server.mjs"), "utf8");
  assert.match(source, /app\.post\(["']\/questions["']/);
  assert.match(source, /validateQuestionRequest\(req\.body\)/);
  assert.match(source, /rawPrompt:\s*buildQuestionPrompt\(request\)/);
});
