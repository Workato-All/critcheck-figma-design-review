import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PROTO_MODES } from "./modes.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const SKILLS = resolve(repo, ".claude/skills");

async function read(relative) {
  return readFile(resolve(repo, relative), "utf8");
}

async function readSkill(name) {
  return readFile(resolve(SKILLS, name, "SKILL.md"), "utf8");
}

/** Every built-in and custom mode's owning skill. */
const MODE_SKILLS = Object.values(PROTO_MODES).map((profile) => profile.skill);

test("every mode's skill exists and is routed by exactly one mode", async () => {
  const present = new Set(
    (await readdir(SKILLS, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  for (const skill of MODE_SKILLS) {
    assert.ok(present.has(skill), `missing skill directory: ${skill}`);
  }
  assert.equal(new Set(MODE_SKILLS).size, MODE_SKILLS.length, "one skill per mode");
});

test("the retired router and all-rounder command are gone", async () => {
  const present = new Set(
    (await readdir(SKILLS, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  for (const retired of ["proto-checks", "review", "design-system-check"]) {
    assert.ok(!present.has(retired), `${retired} should have been removed`);
  }
});

test("onboarding and tour are restored for direct Claude Code/MCP users, but unreachable from the plugin", async () => {
  const present = new Set(
    (await readdir(SKILLS, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  for (const restored of ["onboarding", "tour"]) {
    assert.ok(present.has(restored), `${restored} should be present for direct Claude Code / MCP users`);
    assert.ok(
      !MODE_SKILLS.includes(restored),
      `${restored} must not be routed by PROTO_MODES — it has interactive stops a headless run can't answer`,
    );
  }
});

test("every mode skill reads the kernel and defers severity to it", async () => {
  for (const skill of MODE_SKILLS) {
    const body = await readSkill(skill);
    assert.doesNotMatch(body, /TODO/, `${skill} has a TODO`);
    assert.match(
      body,
      /Read `\.\.\/critiquing-designs\/SKILL\.md` completely/,
      `${skill} must mandate reading the kernel`,
    );
    assert.match(
      body,
      /tie-breaker on top of kernel rule 3|kernel|handoff/i,
      `${skill} must defer to the kernel's triage matrix`,
    );
    assert.doesNotMatch(body, /proto-checks/, `${skill} still points at proto-checks`);
  }
});

test("the kernel keeps severity out of visible annotation messages", async () => {
  const kernel = await readSkill("critiquing-designs");
  assert.match(kernel, /Put priority only in `severity`/);
  assert.match(kernel, /visible `message` must not repeat metadata/);
  assert.match(kernel, /Prefer a complete sentence over changelog notation/);
  assert.doesNotMatch(kernel, /Assign the triage label here/);
  assert.doesNotMatch(kernel, /The enforced prefix stays/);
});

test("no skill references a deleted path", async () => {
  const dead = [
    /references\/simplify\.md/,
    /references\/simplify-examples\.md/,
    /references\/copy-check\.md/,
    /references\/state-check\.md/,
  ];
  const dirs = (await readdir(SKILLS, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  for (const dir of dirs) {
    const body = await readSkill(dir);
    for (const pattern of dead) {
      assert.doesNotMatch(body, pattern, `${dir} references a deleted path: ${pattern}`);
    }
  }
});

test("the kernel owns the promoted state applicability triggers", async () => {
  const rubric = await read(
    ".claude/skills/critiquing-designs/references/evaluation-rubric.md",
  );
  assert.match(rubric, /Applicability triggers/);
  assert.match(rubric, /Agentic action/);
  assert.match(rubric, /empty dataset and zero search results are distinct states/i);
  assert.match(rubric, /Never call a state Missing without recording the evidence/);
});

test("task complexity is an opt-in aspect owned by simplify-designs", async () => {
  const kernel = await read(".claude/skills/critiquing-designs/SKILL.md");
  assert.match(kernel, /Task complexity/);
  assert.match(kernel, /opt-in/);
  assert.match(kernel, /simplify-designs/);
  assert.match(kernel, /Headless runs pre-answer this gate/);
});

test("Simplify keeps the inventory, evidence, and guardrail contract", async () => {
  const skill = await readSkill("simplify-designs");
  for (const field of [
    "Current complexity:",
    "User cost:",
    "Suggested simplification:",
    "Evidence:",
    "Guardrail:",
  ]) {
    assert.ok(skill.includes(field), `simplify contract missing ${field}`);
  }
  for (const section of [
    "Steps",
    "Decisions",
    "Input burden",
    "Competing actions",
    "Progressive disclosure",
  ]) {
    assert.ok(skill.includes(section), `simplify evaluator missing ${section}`);
  }
  assert.match(skill, /figma_read_prototype` \*\*exactly once\*\*/);
  assert.match(skill, /figma_read_simplify_inventory/);
  assert.match(skill, /detail:\"index\"/);
  assert.match(skill, /detail:\"full\"/);
  assert.match(skill, /Do\s+not call `Agent` or `Task`/);
  assert.match(skill, /Do not\s+call `figma_read_page`/);
  assert.match(skill, /exactly one\*\* batched\s+`figma_screenshot`/);
  assert.match(skill, /single\*\*\s+`figma_stage_annotations`/);
  assert.match(skill, /No default annotation-count cap/);
  assert.match(skill, /Medium and Nitpick body to \*\*22\s+words or fewer\*\*/);
  assert.match(skill, /safely clears the 25-word product ceiling/);
  assert.match(skill, /Never state a numeric step\/action total unless every counted\s+item is visible/);
  assert.match(skill, /one-valid-choice selector[\s\S]*defaults to \*\*Medium\*\*/);
  assert.match(skill, /deep link[\s\S]*one concise Ask/);
  assert.match(skill, /Do not optimize for the fewest visible elements/);
  assert.match(skill, /Complexity intentionally kept/);
  assert.doesNotMatch(skill, /references\/examples\.md/);
});

// The literal Original/Suggestion/Why/Coverage field list this used to assert is
// gone: the rationale is described in prose now, and Coverage lines were dropped
// from every output contract.
test("Copy check keeps its mode boundary and required references", async () => {
  const skill = await readSkill("copy-check");
  assert.match(skill, /Do not report layout, visual style, token, component, state, or\s+interaction\s+findings/);
  assert.match(skill, /content-copy-guidelines\.md/);
  assert.match(skill, /conversational-ai-copy-guidelines\.md/);
  assert.match(skill, /glossary\.md/);
  assert.match(skill, /figma_read_copy_inventory/);
  assert.match(skill, /summary\.complete: true/);
  assert.match(skill, /Enumerate `authoredStrings` \*\*and `instanceSpecificStrings`\*\*/);
  assert.match(skill, /`componentContextStrings`:[\s\S]*never lint one in isolation/);
  assert.match(skill, /UI majority, headers, and sibling frames[\s\S]*do not source the winner/);
  assert.match(skill, /preference-only active\/passive[\s\S]*date-format rewrites/);
  assert.match(skill, /call `figma_stage_annotations` exactly once/);
  assert.match(skill, /Rarity is a recall safeguard, not proof by itself/);
  assert.match(skill, /Do\s+not call `Agent` or `Task`/);
  assert.match(skill, /Never stage or ask about a[\s\S]*`\.\.\.` → `…` replacement/);
  const guideline = await readFile(resolve(SKILLS, "critiquing-designs/references/content-copy-guidelines.md"), "utf8");
  assert.match(guideline, /two glyph forms are equivalent for critique/);
});

test("State check requires both matrices and grounded applicability", async () => {
  const skill = await readSkill("state-check");
  for (const field of ["Issue:", "Suggestion:"]) {
    assert.ok(skill.includes(field), `state contract missing ${field}`);
  }
  const skillLines = skill.split("\n");
  for (const banned of ["Missing state:", "Evidence it applies:", "User risk:", "Recommendation:"]) {
    assert.ok(
      !skillLines.some((line) => line.startsWith(banned)),
      `state annotation must not use the retired ${banned} field`,
    );
  }
  assert.match(skill, /Screen × state/);
  assert.match(skill, /Control or path × state/);
  assert.match(skill, /Never mark a cell Missing without recording the evidence/);
  assert.match(skill, /figma_read_state_inventory/);
  assert.match(skill, /detail:index/);
  assert.match(skill, /detail:full/);
  assert.match(skill, /do not call `Agent` or `Task`/i);
  assert.match(skill, /exactly one batched\s+`figma_screenshot` call/i);
  assert.match(skill, /no default annotation-count cap/i);
  assert.match(skill, /Medium\/Nitpick bodies to at most 22/);
  assert.match(skill, /questions to at most\s+20 words/);
  assert.match(skill, /Never call `Grep`, `Glob`, `Bash`/);
  assert.match(skill, /All `❓` State Asks default to \*\*Medium-Priority\*\*/);
  assert.match(skill, /external-provider handoff[\s\S]*exactly one concise Medium Ask/);
  assert.match(skill, /complete destructive confirmation does not[\s\S]*prove/);
  assert.match(skill, /deliberately usable partial state[\s\S]*partial completion is supported/);
  assert.match(skill, /Do not ask generic client-vs-server/);
});

test("Flow & hierarchy check stays a narrow profile", async () => {
  const skill = await readSkill("flow-hierarchy-check");
  assert.match(skill, /Copy check and the kernel's Step 3d style sweep \*\*do not run\*\*/);
  assert.match(skill, /figma_read_prototype` \*\*exactly once\*\*/);
  assert.match(skill, /Canvas adjacency is not a flow/);
  assert.match(skill, /Naming & terminology \(copy check\)/);
  assert.match(skill, /Accessibility & theming \(out of plugin scope\)/);
  assert.match(skill, /figma_read_flow_inventory/);
  assert.match(skill, /detail:"index"/);
  assert.match(skill, /detail:"full"/);
  assert.match(skill, /Do not\s+call `Agent` or `Task`/);
  assert.match(skill, /exactly one.*figma_screenshot/s);
  assert.match(skill, /No default annotation-count cap/);
  assert.match(skill, /consequenceSensitiveConfirmations/);
  assert.match(skill, /blockedRecoveryCandidates/);
  assert.match(skill, /differingDestructiveConfirmationVariants/);
  assert.match(skill, /presumed illustrative demonstration data/);
  assert.match(skill, /Questions default to Medium/);
});

test("focused Copy bounds cached slices and visual evidence to one batch", async () => {
  const skill = await readSkill("copy-check");
  assert.match(skill, /six cached slices maximum/);
  assert.match(skill, /exactly one.*figma_screenshot/s);
  assert.match(skill, /12 node\s+ids maximum/);
  assert.match(skill, /After the shared batch, make no further inventory,\s*read, or screenshot calls/);
  assert.match(skill, /not a annotation-count cap/);
  assert.match(skill, /ranked overflow/);
  assert.match(skill, /verified mechanical-signal and whole-inventory/);
  assert.match(skill, /distinct sets\s+require distinct ledger rows and anchors/);
  assert.match(skill, /genericStandaloneLabels/);
  assert.match(skill, /cannot be High\/Blocker/);
  assert.match(skill, /per the copy guidelines/);
  assert.match(skill, /assistant, bot, app, or user bubble as runtime\/context content/);
  assert.match(skill, /cannot supply one side of a terminology comparison/);
  assert.match(skill, /Do not call Grep, Glob, Bash/);
  assert.match(skill, /Draft the complete concise final\s+response \*\*before\*\* that staging call/);
});

test("the pre-handoff audit composes all four active checks and returns a verdict", async () => {
  const skill = await readSkill("handoff-check");
  for (const composed of [
    "flow-hierarchy-check",
    "simplify-designs",
    "copy-check",
    "state-check",
  ]) {
    assert.ok(skill.includes(composed), `audit must compose ${composed}`);
  }
  assert.match(skill, /✅ READY/);
  assert.match(skill, /🛑 NOT READY/);
  assert.match(skill, /No triage-clean skipping/);
  assert.match(skill, /one shared evidence set/i);
  assert.match(skill, /Deduplicate across checks/);
  assert.match(skill, /PRD contradiction is\s+always NOT READY/);
  assert.match(skill, /Hardcode sentinel — one message maximum/);
  assert.match(skill, /Lint Roller/);
  assert.match(skill, /Figma's Design Check plugin/);
  for (const excluded of ["hidden nodes", "looseObject", "spec/decorative/annotation", "remote/pristine component instances"]) {
    assert.ok(skill.includes(excluded), `hardcode sentinel must exclude ${excluded}`);
  }
  assert.doesNotMatch(skill, /design-system-check/);
});
