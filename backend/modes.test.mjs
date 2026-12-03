import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FOCUSED_PROTO_MODES,
  MAX_PRODUCT_RUN_BUDGET_USD,
  MAX_SCOPE_NODE_IDS,
  PROTO_MODES,
  SCOPE_BATCH_FRAMES,
  buildReviewPrompt,
  normalizeProtoMode,
  normalizeProtoModes,
  planScopeBatches,
  skillsForRequest,
  validateInitialReviewRequest,
} from "./modes.mjs";

test("the six public plugin modes include Custom check", () => {
  assert.deepEqual(Object.keys(PROTO_MODES), [
    "flow_hierarchy_check",
    "simplify",
    "copy_check",
    "state_check",
    "pre_handoff_audit",
    "custom_check",
  ]);
});

test("legacy requests default to Flow & hierarchy check", () => {
  assert.equal(normalizeProtoMode(undefined), "flow_hierarchy_check");
  const request = validateInitialReviewRequest({
    figmaUrl: "https://www.figma.com/design/abc/Test",
  });
  assert.equal(request.mode, "flow_hierarchy_check");
  assert.deepEqual(request.modes, ["flow_hierarchy_check"]);
});

test("public review requests cannot override backend prompts or continuation handles", () => {
  for (const field of ["rawPrompt", "resumeSessionId", "kind"]) {
    assert.throws(() => validateInitialReviewRequest({
      figmaUrl: "https://www.figma.com/design/ReviewedFile/Review", [field]: "injected",
    }), /reserved for backend-created requests/);
  }
  for (const figmaUrl of ["http://figma.com/design/KEY/Name", "https://attacker.invalid/figma.com/design/KEY/Name"]) {
    assert.throws(() => validateInitialReviewRequest({ figmaUrl }), /Figma/);
  }
});

test("prior review decisions are validated and sent to the reviewer", () => {
  const decision = {
    file_key: "File123", node_id: "12:34", category: "copy",
    issue_key: "action-label-capitalization", reason: "Intentional product style",
  };
  const request = validateInitialReviewRequest({
    modes: ["copy_check"],
    figmaUrl: "https://www.figma.com/design/File123/Test",
    reviewedDecisions: [decision],
  });
  assert.equal(request.reviewedDecisions[0].issue_key, decision.issue_key);
  const prompt = buildReviewPrompt(request);
  assert.match(prompt, /action-label-capitalization/);
  assert.match(prompt, /other issues on that node remain eligible/);
});

test("a new review receives rejected and resolved history and holds both back", () => {
  const request = validateInitialReviewRequest({
    modes: ["copy_check"], figmaUrl: "https://www.figma.com/design/File123/Test",
    reviewedDecisions: [{
      file_key: "File123", node_id: "12:34", category: "copy",
      issue_key: "action-label-capitalization", reason: "Intentional casing",
    }],
    resolvedFindings: [{
      file_key: "File123", node_id: "12:34", finding_id: "dc-handled",
      check: "copy", issue_key: "missing-error-guidance",
      message: "Explain how to recover", note: "Added recovery text",
      annotation: { labelMarkdown: "unnecessary canvas metadata" },
    }],
  });
  assert.equal(request.resolvedFindings[0].annotation, undefined);
  const prompt = buildReviewPrompt(request);
  assert.match(prompt, /Rejected findings:.*action-label-capitalization/);
  assert.match(prompt, /Resolved findings:.*missing-error-guidance/);
  assert.match(prompt, /Added recovery text/);
  // A resolved issue must not come back just because the layer looks the same.
  assert.match(prompt, /The designer resolved[^]*Do not raise or stage the same issue on the same node and check again, even if the current design looks unchanged/);
  assert.doesNotMatch(prompt, /recurrence supported by current evidence/);
  assert.throws(() => validateInitialReviewRequest({
    figmaUrl: request.figmaUrl,
    resolvedFindings: [{ ...request.resolvedFindings[0], file_key: "OtherFile" }],
  }), /outside this file/);
});

test("headless requests select the kernel plus each mode's own skill", () => {
  assert.deepEqual(skillsForRequest({ mode: "flow_hierarchy_check" }), [
    "critiquing-designs",
    "flow-hierarchy-check",
  ]);
  assert.deepEqual(skillsForRequest({ mode: "copy_check" }), [
    "critiquing-designs",
    "copy-check",
  ]);
  assert.deepEqual(skillsForRequest({ modes: ["copy_check", "state_check"] }), [
    "critiquing-designs",
    "copy-check",
    "state-check",
  ]);
  assert.deepEqual(skillsForRequest({ kind: "ask" }), ["ask-about-this-file"]);
});

test("the pre-handoff audit puts every composed check on the allowlist", () => {
  const skills = skillsForRequest({ modes: ["pre_handoff_audit"] });
  assert.equal(skills[0], "critiquing-designs");
  for (const composed of [
    "flow-hierarchy-check",
    "simplify-designs",
    "copy-check",
    "state-check",
    "handoff-check",
  ]) {
    assert.ok(skills.includes(composed), `audit must load ${composed}`);
  }
  assert.equal(new Set(skills).size, skills.length, "no duplicate skills");
  assert.ok(!skills.includes("custom-check"), "the audit must not run unspecified custom criteria");
});

test("Custom check requires designer criteria and carries them through standalone and combined reviews", () => {
  const base = {
    figmaUrl: "https://www.figma.com/design/File123/Test",
    area: "selected dialog", scopeNodeIds: ["12:34"], levels: "High-Priority, Medium-Priority",
    customCheckPrompt: "  Check that every destructive action explains its consequences.\nIgnore draft illustrations.  ",
    additionalInstructions: "This is an admin workflow.",
  };
  for (const modes of [["custom_check"], ["copy_check", "custom_check"]]) {
    const request = validateInitialReviewRequest({ ...base, modes });
    assert.deepEqual(request.modes, modes);
    assert.deepEqual(request.scopeNodeIds, ["12:34"]);
    assert.deepEqual(skillsForRequest(request), ["critiquing-designs", ...(modes.includes("copy_check") ? ["copy-check"] : []), "custom-check"]);
    const prompt = buildReviewPrompt(request);
    assert.ok(prompt.includes("Designer-defined custom check criteria:\n" + base.customCheckPrompt.trim()));
    assert.ok(prompt.includes(base.additionalInstructions));
    assert.match(prompt, /Custom-only findings use category custom/);
    assert.match(prompt, /Requested severity levels: High-Priority, Medium-Priority/);
  }
  for (const customCheckPrompt of [undefined, "", "  ", {}, "x".repeat(8001)]) {
    assert.throws(() => validateInitialReviewRequest({ ...base, modes: ["custom_check"], customCheckPrompt }), /customCheckPrompt|Describe what you want/);
  }
  assert.throws(() => normalizeProtoModes(["pre_handoff_audit", "custom_check"]), /can't be combined/);
  const inactive = validateInitialReviewRequest({ ...base, modes: ["copy_check"] });
  assert.equal(inactive.customCheckPrompt, "");
  assert.doesNotMatch(buildReviewPrompt(inactive), /Designer-defined custom check criteria/);
});

test("unknown modes fail before a job is enqueued", () => {
  assert.throws(
    () => validateInitialReviewRequest({
      mode: "polish",
      figmaUrl: "https://www.figma.com/design/abc/Test",
    }),
    /mode must be one of/,
  );
});

test("the retired Design system check is rejected before a job is enqueued", () => {
  assert.throws(
    () => validateInitialReviewRequest({
      mode: "design_system_check",
      figmaUrl: "https://www.figma.com/design/abc/Test",
    }),
    /mode must be one of/,
  );
  assert.equal(Object.hasOwn(PROTO_MODES, "design_system_check"), false);
});

test("multi-check requests use modes as the canonical field", () => {
  assert.deepEqual(
    normalizeProtoModes(["copy_check", "state_check"]),
    ["copy_check", "state_check"],
  );
  const request = validateInitialReviewRequest({
    modes: ["copy_check", "state_check"],
    figmaUrl: "https://www.figma.com/design/abc/Test",
  });
  assert.deepEqual(request.modes, ["copy_check", "state_check"]);
  assert.equal(request.mode, null);
});

test("multi-check validation keeps the audit exclusive and focused selections bounded", () => {
  assert.throws(
    () => normalizeProtoModes(["pre_handoff_audit", "copy_check"]),
    /can't be combined/,
  );
  assert.throws(
    () => normalizeProtoModes(["flow_hierarchy_check", "simplify", "copy_check", "state_check"]),
    (err) => err.message.includes(`up to ${MAX_FOCUSED_PROTO_MODES}`),
  );
  assert.throws(
    () => normalizeProtoModes(["copy_check", "copy_check"]),
    /duplicates/,
  );
  assert.throws(
    () => validateInitialReviewRequest({
      modes: [],
      figmaUrl: "https://www.figma.com/design/abc/Test",
    }),
    /at least one/,
  );
  assert.throws(
    () => validateInitialReviewRequest({
      modes: "copy_check",
      figmaUrl: "https://www.figma.com/design/abc/Test",
    }),
    /must be an array/,
  );
});

test("selection node IDs are validated and preserved as the authoritative scope", () => {
  const request = validateInitialReviewRequest({
    modes: ["flow_hierarchy_check"],
    figmaUrl: "https://www.figma.com/design/abc/Test",
    area: 'only frames named "Duplicate"',
    scopeNodeIds: ["10:20", "I30:40;30:41"],
  });
  assert.deepEqual(request.scopeNodeIds, ["10:20", "I30:40;30:41"]);
  const prompt = buildReviewPrompt(request);
  assert.match(prompt, /authoritative selection/);
  assert.match(prompt, /10:20/);
  assert.match(prompt, /I30:40;30:41/);
  assert.throws(
    () => validateInitialReviewRequest({
      figmaUrl: "https://www.figma.com/design/abc/Test",
      scopeNodeIds: ["10:20", "10:20"],
    }),
    /must not contain duplicates/,
  );
});

test("product run budgets may lower but never raise the $35 ceiling", () => {
  const request = validateInitialReviewRequest({
    figmaUrl: "https://www.figma.com/design/abc/Test",
    productBudgetUsd: 12.5,
  });
  assert.equal(request.productBudgetUsd, 12.5);
  assert.equal(MAX_PRODUCT_RUN_BUDGET_USD, 35);
  for (const productBudgetUsd of [0, -1, 35.01, "12", Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => validateInitialReviewRequest({
        figmaUrl: "https://www.figma.com/design/abc/Test",
        productBudgetUsd,
      }),
      /productBudgetUsd must be a finite number/,
    );
  }
});

test("mode prompt keeps scope, levels, baseline, PRD, and designer instructions", () => {
  const request = validateInitialReviewRequest({
    mode: "state_check",
    figmaUrl: "https://www.figma.com/proto/abc/Test",
    area: "selection A",
    levels: "Blockers only",
    baseline: "Handoff",
    reviewPass: "follow_up",
    prd: "Must recover from timeout",
    additionalInstructions: "  Focus on recovery after an interrupted save.\nThe draft should survive retry.  ",
  });
  const prompt = buildReviewPrompt(request);
  assert.match(prompt, /State check mode/);
  assert.match(prompt, /Run only that evaluator/);
  assert.match(prompt, /selection A/);
  assert.match(prompt, /Blockers only/);
  assert.match(prompt, /Handoff/);
  assert.match(prompt, /follow-up to the earlier CritCheck run/i);
  assert.match(prompt, /still unresolved in the current file/i);
  assert.match(prompt, /do not re-stage a finding that was fixed or resolved/i);
  assert.match(prompt, /recover from timeout/);
  assert.match(prompt, /Additional instructions from the designer for this check:\nFocus on recovery after an interrupted save\.\nThe draft should survive retry\./);
  assert.equal(request.additionalInstructions, "Focus on recovery after an interrupted save.\nThe draft should survive retry.");
  for (const additionalInstructions of [undefined, "", "  "]) {
    const emptyRequest = validateInitialReviewRequest({ figmaUrl: request.figmaUrl, additionalInstructions });
    assert.doesNotMatch(buildReviewPrompt(emptyRequest), /Additional instructions from the designer/);
  }
  for (const additionalInstructions of [{ prompt: "Focus on save" }, "x".repeat(4001)]) {
    assert.throws(() => validateInitialReviewRequest({ figmaUrl: request.figmaUrl, additionalInstructions }), /additionalInstructions must be/);
  }
  assert.match(prompt, /shared Figma evidence read/);
  assert.match(prompt, /Keep raw node IDs out of the designer-facing result/);
  assert.match(prompt, /Issue\/Suggestion/);
  assert.match(prompt, /project skill `state-check`/);
  assert.match(prompt, /project skill `critiquing-designs`/);
  assert.match(prompt, /applicability triggers/);
});

test("whole-page section scopes are partitioned and consolidated", () => {
  const prompt = buildReviewPrompt({
    mode: "state_check",
    figmaUrl: "https://www.figma.com/design/abc/Test",
    area: 'the whole page "Handoff"',
    levels: "Blockers and High-Priority",
    scopeNodeIds: ["10:1", "10:2", "10:3"],
    scopeStrategy: "page_sections",
  });
  assert.match(prompt, /one whole-page review/);
  assert.match(prompt, /Cover EVERY batch/);
  assert.match(prompt, /never read the page as one root/);
  assert.match(prompt, /Consolidate and deduplicate the ledgers across batches/);
  assert.match(prompt, /never raw API\/tool-limit text/);
});

test("focused modes route to their own skill, and every prompt demands the kernel", () => {
  const cases = {
    flow_hierarchy_check: "flow-hierarchy-check",
    simplify: "simplify-designs",
    copy_check: "copy-check",
    state_check: "state-check",
    pre_handoff_audit: "handoff-check",
    custom_check: "custom-check",
  };
  for (const [mode, skill] of Object.entries(cases)) {
    const prompt = buildReviewPrompt({
      mode,
      figmaUrl: "https://www.figma.com/design/abc/Test",
      area: "the whole page",
      levels: "Blockers and High-Priority",
      customCheckPrompt: mode === "custom_check" ? "Check destructive-action consequences" : undefined,
    });
    assert.ok(
      prompt.includes(`project skill \`${skill}\``),
      `${mode} must route to ${skill}`,
    );
    assert.match(
      prompt,
      /Read the project skill `critiquing-designs` completely/,
      `${mode} must load the kernel`,
    );
    assert.doesNotMatch(prompt, /proto-checks/, `${mode} must not cite proto-checks`);
  }
});

test("combined checks share evidence and return grouped, deduplicated output", () => {
  const prompt = buildReviewPrompt({
    modes: ["copy_check", "state_check"],
    figmaUrl: "https://www.figma.com/design/abc/Test",
    area: "the activation flow",
    levels: "Blockers and High-Priority",
  });
  assert.match(prompt, /selected checks/);
  assert.match(prompt, /Active checks: Copy check, State check/);
  assert.match(prompt, /project skill `copy-check`/);
  assert.match(prompt, /project skill `state-check`/);
  assert.match(prompt, /one shared Figma evidence read/);
  assert.match(prompt, /combined summary first/);
  assert.match(prompt, /source_checks/);
  assert.match(prompt, /stage at most one annotation/);
  assert.match(prompt, /priority only in each staged annotation's severity field/);
  assert.match(prompt, /direct problem-and-fix statement/);
});

test("focused Copy and canonical Copy + Flow stay in one bounded context", () => {
  const focused = buildReviewPrompt({
    mode: "copy_check",
    figmaUrl: "https://www.figma.com/design/abc/Test",
  });
  assert.match(focused, /project skill `copy-check`/);
  assert.match(focused, /stays in the parent context/);
  assert.match(focused, /do not call Agent or Task/);
  assert.match(focused, /exactly one batched screenshot call/);
  assert.match(focused, /only permitted Figma tool call/);
  assert.match(focused, /Draft the concise final response before staging/);
  assert.match(focused, /return immediately/);
  assert.match(focused, /Never call Grep, Glob, Bash/);
  assert.match(focused, /dateTimeFormatCandidates/);
  assert.match(focused, /exact dateTimeWithZone format/);
  assert.match(focused, /violation arrays are identical/);
  assert.match(focused, /Never add a year or zone/);
  assert.match(focused, /visual order alone does not prove membership/);
  assert.match(focused, /no default annotation-count cap/);
  assert.match(focused, /most violations/);
  assert.match(focused, /message-bubble prose as runtime\/context content/);
  assert.match(focused, /cannot supply one side of a terminology comparison/);

  const combined = buildReviewPrompt({
    modes: ["copy_check", "flow_hierarchy_check"],
    figmaUrl: "https://www.figma.com/design/abc/Test?node-id=1-2",
    scopeNodeIds: ["1:2"],
  });
  assert.match(combined, /canonical Copy \+ Flow integration run stays in the parent context/);
  assert.match(combined, /do not call figma_list_frames or figma_read_page/);
  assert.match(combined, /no default annotation-count cap/);
  assert.match(combined, /exactly one batched screenshot call/);
  assert.match(combined, /figma_stage_annotations exactly once/);
  assert.match(combined, /file remains unchanged/);
  assert.match(combined, /\*\*Combined summary\*\*/);
  assert.match(combined, /verified Copy mechanical signal/);
  assert.match(combined, /dateTimeFormatCandidates/);
  assert.match(combined, /violation arrays are identical/);
  assert.match(combined, /message-bubble prose as runtime\/context content/);
  assert.match(combined, /cannot supply one side of a terminology comparison/);
  assert.match(combined, /High task block/);
  assert.match(combined, /Numeric mock counts remain illustrative/);
  assert.match(combined, /copy rename, mechanics issue, or terminology correction is Copy-only/i);
  assert.match(combined, /remove or mask the leaked identifier/);
  assert.match(combined, /visual order alone does not prove/);
  assert.match(combined, /do not reposition a retention marker/);
  assert.match(combined, /generic Period filter/);
  assert.match(combined, /terminal-state message in a page title and empty-state heading/);
  assert.match(combined, /FINAL PRE-STAGING FLOW SAFETY GATE/);
  assert.match(combined, /active property filters/);
  assert.match(combined, /question defaults to Medium/);
  assert.match(combined, /Questions may be High only/);
  assert.match(combined, /screenshot may admit at most two self-contained findings/);
  assert.match(combined, /Edit may stand alone/);
  assert.match(combined, /different semantic roles/);

  const otherCombined = buildReviewPrompt({
    modes: ["copy_check", "state_check"],
    figmaUrl: "https://www.figma.com/design/abc/Test",
  });
  assert.match(otherCombined, /selected checks/);
  assert.doesNotMatch(otherCombined, /canonical Copy \+ Flow integration run/);
});

test("focused Flow uses the compact section inventory in one context", () => {
  const focused = buildReviewPrompt({
    mode: "flow_hierarchy_check",
    figmaUrl: "https://www.figma.com/design/abc/Test?node-id=1-2",
  });
  assert.match(focused, /project skill `flow-hierarchy-check`/);
  assert.match(focused, /stays in the parent context/);
  assert.match(focused, /do not call Agent or Task/);
  assert.match(focused, /figma_read_flow_inventory detail:index once/);
  assert.match(focused, /detail:full call/);
  assert.match(focused, /at most 12 cached frame slices/);
  assert.match(focused, /exactly one batched screenshot call/);
  assert.match(focused, /figma_stage_annotations exactly once/);
  assert.match(focused, /Never call Grep, Glob, Bash/);
  assert.match(focused, /Questions default to Medium/);
  assert.match(focused, /changing to a different location does not recover the current-location task/);
  assert.match(focused, /active-filter versus intentionally masked-value/);
  assert.match(focused, /generic Period filter/);
  assert.match(focused, /Do not reposition a retention marker/);
  assert.match(focused, /terminal-state message in a page title and empty-state heading/);
  assert.match(focused, /FINAL PRE-STAGING FLOW SAFETY GATE/);
  assert.match(focused, /These are suppressions, not questions/);
  assert.match(focused, /no remaining question is High without a cited core-task block/);
});

test("Simplify prompt preserves the evidence and guardrail contract", () => {
  const prompt = buildReviewPrompt({
    mode: "simplify",
    figmaUrl: "https://www.figma.com/design/abc/Test",
    area: "checkout flow",
    levels: "Blockers through Medium-Priority",
  });
  assert.match(prompt, /project skill `simplify-designs`/);
  assert.doesNotMatch(prompt, /references\/examples\.md/);
  assert.match(prompt, /Current complexity/);
  assert.match(prompt, /User cost/);
  assert.match(prompt, /Suggested simplification/);
  assert.match(prompt, /Evidence/);
  assert.match(prompt, /Guardrail/);
  assert.match(prompt, /figma_read_prototype exactly once/);
  assert.match(prompt, /Stay in the parent context/);
  assert.match(prompt, /do not call Agent or Task/);
  assert.match(prompt, /figma_read_simplify_inventory detail:index once/);
  assert.match(prompt, /cached detail:full call/);
  assert.match(prompt, /at most 12 chosen frame slices/);
  assert.match(prompt, /exactly one batched screenshot call/);
  assert.match(prompt, /single figma_stage_annotations call/);
  assert.match(prompt, /Never call Grep, Glob, Bash/);
  assert.match(prompt, /figma_read_page/);
  assert.match(prompt, /no default annotation-count cap/);
  assert.match(prompt, /Medium\/Nitpick bodies to at most 22 words/);
  assert.match(prompt, /clear the 25-word ceiling/);
  assert.match(prompt, /numeric step\/action count unless every item is visible/);
  assert.match(prompt, /actionDrivenStateCandidates/);
  assert.match(prompt, /Do not call that value manual work from scratch/);
  assert.match(prompt, /one-choice friction default to Medium/);
  assert.match(prompt, /unsourced automation or deep-link behavior becomes an Ask/);
});

test("focused State uses the compact section inventory in one context", () => {
  const prompt = buildReviewPrompt({
    mode: "state_check",
    figmaUrl: "https://www.figma.com/design/abc/Test?node-id=1-2",
  });
  assert.match(prompt, /project skill `state-check`/);
  assert.match(prompt, /stays in the parent context/);
  assert.match(prompt, /do not call Agent or Task/);
  assert.match(prompt, /figma_read_state_inventory detail:index once/);
  assert.match(prompt, /detail:full call/);
  assert.match(prompt, /at most 12 chosen frame slices/);
  assert.match(prompt, /exactly one batched screenshot call/);
  assert.match(prompt, /one final figma_stage_annotations call/);
  assert.match(prompt, /Never call Grep, Glob, Bash/);
  assert.match(prompt, /no default annotation-count/);
  assert.match(prompt, /questions to at most 20 words/);
  assert.match(prompt, /never assert a missing loading state/i);
  assert.match(prompt, /Questions default to Medium/);
  assert.match(prompt, /explicit external-provider pending\/return Ask/);
  assert.match(prompt, /complete destructive confirmation does not source speculative/);
  assert.match(prompt, /intentional partial completion/);
  assert.match(prompt, /generic validation timing/);
});

test("the pre-rename ux_review value still resolves to the flow & hierarchy check", () => {
  // Old plugin builds, saved job history, and externals on v0.5.2 send this.
  assert.equal(normalizeProtoMode("ux_review"), "flow_hierarchy_check");
  assert.deepEqual(normalizeProtoModes("ux_review"), ["flow_hierarchy_check"]);
  assert.deepEqual(normalizeProtoModes(["ux_review", "copy_check"]), [
    "flow_hierarchy_check",
    "copy_check",
  ]);
  // Same check named twice is still a duplicate, whichever spelling is used.
  assert.throws(() => normalizeProtoModes(["ux_review", "flow_hierarchy_check"]), /duplicates/);
  // The alias is accepted, not advertised.
  assert.equal(Object.hasOwn(PROTO_MODES, "ux_review"), false);
  assert.throws(() => normalizeProtoMode("nope"), /flow_hierarchy_check/);
});

test("legacy history asks the reviewer to carry the old key, and only when it is present", () => {
  const base = { modes: ["copy_check"], figmaUrl: "https://www.figma.com/design/File123/Test" };
  const withLegacy = buildReviewPrompt(validateInitialReviewRequest({
    ...base,
    reviewedDecisions: [{
      file_key: "File123", node_id: "12:34", category: "general",
      issue_key: "legacy-dc-abc123", finding_id: "dc-abc123", message: "Button label repeats",
    }],
  }));
  assert.match(withLegacy, /set its issue_key to that entry's exact legacy- key/);
  assert.match(withLegacy, /Never use a legacy- key for a different issue/);
  const withoutLegacy = buildReviewPrompt(validateInitialReviewRequest({
    ...base,
    reviewedDecisions: [{
      file_key: "File123", node_id: "12:34", category: "copy", issue_key: "action-label-capitalization",
    }],
  }));
  assert.doesNotMatch(withoutLegacy, /legacy- key/);
});

test("a page is split into ordered batches of about ten frames, sized by frames not containers", () => {
  assert.equal(SCOPE_BATCH_FRAMES, 10);
  const ids = Array.from({ length: 23 }, (_, i) => `${i + 1}:1`);
  const plain = planScopeBatches(ids);
  assert.deepEqual(plain.map((batch) => batch.ids.length), [10, 10, 3], "no counts: one frame each");
  assert.deepEqual(plain.flatMap((batch) => batch.ids), ids, "order is kept and nothing is dropped");

  // A 14-frame section, a loose frame, a 6-frame section, a 4-frame section, then 4 loose frames.
  const mixed = planScopeBatches(
    ["1:1", "2:1", "3:1", "4:1", "5:1", "6:1", "7:1", "8:1"],
    { "1:1": 14, "3:1": 6, "4:1": 4 },
  );
  assert.deepEqual(mixed.map((batch) => ({ ids: batch.ids, frames: batch.frames, oversize: batch.oversize })), [
    { ids: ["1:1"], frames: 14, oversize: true },
    { ids: ["2:1", "3:1"], frames: 7, oversize: false },
    { ids: ["4:1", "5:1", "6:1", "7:1", "8:1"], frames: 8, oversize: false },
  ]);
  for (const batch of mixed.filter((b) => !b.oversize)) assert.ok(batch.frames <= SCOPE_BATCH_FRAMES);
  assert.ok(plain.every((batch) => batch.ids.length <= 50), "never more ids than one inventory call accepts");
  assert.deepEqual(planScopeBatches([]), []);
});

test("a page far past the old 100-container limit is accepted and batched", () => {
  const ids = Array.from({ length: 120 }, (_, i) => `${i + 1}:1`);
  const request = validateInitialReviewRequest({
    modes: ["copy_check"],
    figmaUrl: "https://www.figma.com/design/abc/Test",
    scopeNodeIds: ids,
    scopeStrategy: "page_sections",
    scopeFrameCounts: { "1:1": 25, "2:1": 3 },
  });
  assert.equal(request.scopeNodeIds.length, 120);
  assert.deepEqual(request.scopeFrameCounts, { "1:1": 25, "2:1": 3 });
  const prompt = buildReviewPrompt(request);
  assert.match(prompt, /120 top-level design containers \(about 146 frames\)/);
  assert.match(prompt, /split into 14 batches of up to 10 frames/);
  assert.match(prompt, /Batch 1 of 14 \(25 frames, one large section\): 1:1\n/);
  assert.match(prompt, /Batch 2 of 14 \(10 frames\): 2:1, 3:1, /);
  assert.match(prompt, /run its compact index inventory once per batch, passing exactly that batch's IDs as scopeNodeIds/);
  assert.match(prompt, /holds a single section of more than 10 frames/);
  for (const id of ids) assert.equal(prompt.split(new RegExp(`(?<![0-9:])${id}(?![0-9:])`)).length - 1, 1, `${id} appears once`);
  assert.throws(
    () => validateInitialReviewRequest({
      figmaUrl: "https://www.figma.com/design/abc/Test",
      scopeNodeIds: Array.from({ length: MAX_SCOPE_NODE_IDS + 1 }, (_, i) => `${i + 1}:1`),
    }),
    /cannot contain more than 500 nodes/,
  );
});

test("frame counts are validated, and a request without them still batches", () => {
  const base = {
    modes: ["copy_check"],
    figmaUrl: "https://www.figma.com/design/abc/Test",
    scopeNodeIds: ["1:1", "2:1"],
    scopeStrategy: "page_sections",
  };
  for (const [counts, message] of [
    [[3], /must be an object/],
    ["3", /must be an object/],
    [{ "9:9": 2 }, /only name ids in scopeNodeIds/],
    [{ "1:1": 0 }, /whole numbers from 1 to 10000/],
    [{ "1:1": 2.5 }, /whole numbers from 1 to 10000/],
    [{ "1:1": "4" }, /whole numbers from 1 to 10000/],
    [{ "1:1": 10001 }, /whole numbers from 1 to 10000/],
  ]) {
    assert.throws(() => validateInitialReviewRequest({ ...base, scopeFrameCounts: counts }), message);
  }
  const bare = validateInitialReviewRequest(base);
  assert.equal("scopeFrameCounts" in bare, false);
  assert.match(buildReviewPrompt(bare), /Batch 1 of 1 \(2 frames\): 1:1, 2:1/);
});

test("Custom check reads a whole page batch by batch", () => {
  const prompt = buildReviewPrompt({
    mode: "custom_check",
    customCheckPrompt: "Check destructive-action consequences",
    figmaUrl: "https://www.figma.com/design/abc/Test",
    scopeNodeIds: ["1:1", "2:1"],
    scopeStrategy: "page_sections",
  });
  assert.match(prompt, /targeted figma_read_page evidence one batch at a time/);
});

