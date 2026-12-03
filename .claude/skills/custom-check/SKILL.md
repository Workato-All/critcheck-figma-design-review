---
name: custom-check
description: Reviews a Figma scope against criteria written by the designer in the plugin's Customise your check option, and stages supported findings as annotations. Use for mode=custom_check with a supplied customCheckPrompt, alone or alongside selected focused checks.
---

# Custom check

Read `../critiquing-designs/SKILL.md` completely. Reuse the kernel's scope,
evidence, Verify/Ask routing, severity, annotation quality, anchoring,
deduplication, and final self-check rules.

The supplied **Designer-defined custom check criteria** determine this
check's evaluation lens. Follow the designer's explicit focus, constraints,
and exclusions. A specific custom criterion takes precedence over a default
rubric or aspect exclusion; it does not remove the need for current evidence.
Do not run the kernel's default scorecard or unrelated sweeps. Other checks
selected alongside Custom check retain their own evaluation lenses.

## Review

- Translate the criteria into a short internal checklist of verifiable
  questions. Treat them as what to inspect, not proof of a defect. When a
  criterion is ambiguous, state a narrow interpretation and proceed within
  the supplied scope; never invent product behavior or requirements.
- Stay in the parent context. Locate the in-scope frames with
  `figma_list_frames`, then use targeted `figma_read_page` reads for the
  evidence the criteria need. Reuse reads from other selected checks.
  For whole-page work, inspect each supplied section partition and report
  incomplete coverage. Use `figma_read_prototype` when the criteria concern
  encoded paths; canvas proximity does not establish a transition.
- Inspect existing annotations and requirements before judging a candidate.
  Verify appearance-dependent claims in `figma_screenshot`. A criterion
  that depends on runtime behavior unavailable in the file remains an
  evidence limitation or a legitimate element-specific Ask, following the
  kernel's hedge test.
- Honor prior rejected and resolved decisions. Reuse the semantic `issue_key`
  for the same violated criterion and affected UI part across runs. Different
  criteria or independent issues on a layer need different keys; never use
  the entire custom prompt or finding prose as the issue identity.
- Apply the kernel's severity and concise annotation rules. Set
  `source_checks: ["custom_check"]` and `category: "custom"` for a finding
  supported only by the custom criteria. A finding independently supported
  by another selected check includes both source checks and is staged once.
- After the shared final self-check, call `figma_stage_annotations` exactly
  once with the final deduplicated findings at the requested severity levels.
  When no supported eligible finding survives, skip staging and say so.
  The tool stages data; the open plugin adds the completed findings as
  annotations to relevant layers. Do not edit the design itself.

## Reply

Summarize what was checked against the designer's criteria, the supported
findings and pending annotation count, and any evidence or coverage limits.
Use visible layer or frame names, with no raw node IDs in the reply.
An all-clear applies only to criteria supported by the inspected evidence.
For a combined run, provide the Custom check section alongside the other
selected checks and deduplicate shared findings before reporting totals.
