# Proto checks — product contract

Status: implementation contract for the Figma plugin. This document is the
source of truth for mode names, request values, scope, and output boundaries.

Implementation status:

- Dedicated evaluators shipped: Simplify, Copy check, and State check.
- Structured route with shared-review fallback: Flow & hierarchy check.
- Multi-check orchestration: the plugin runs up to three focused profiles in
  one shared-evidence job; Pre-handoff audit remains the all-four preset.

## Product model

The designer opens **CritCheck** in Figma, chooses one to three focused
checks (or the all-four Pre-handoff audit preset), chooses a
page/selection/custom scope, and starts one job. The plugin sends a structured
check list to the backend; the backend must never infer checks from prose.

| Plugin label | Request value | Purpose |
|---|---|---|
| Flow & hierarchy check | `flow_hierarchy_check` | Evaluate hierarchy, flow, clarity, information architecture, and pattern usage. |
| Simplify | `simplify` | Find opportunities to reduce steps, decisions, repeated input, competing actions, and cognitive load. |
| Copy check | `copy_check` | Rewrite unclear or off-tone authored UI copy using the team profile's voice and terminology. |
| State check | `state_check` | Identify missing empty, loading, error, permission, validation, timeout, abandonment, success, and edge states, and the decisions the drawn states leave open. |
| Pre-handoff audit | `pre_handoff_audit` | Run all four active checks over one evidence set, deduplicate findings, and return a Ready / Not ready verdict. |

`modes` is the canonical request field. It contains one to three focused mode
values, or exactly `pre_handoff_audit`; the audit cannot be combined with other
values. Legacy clients that omit `mode` are treated as `flow_hierarchy_check` (and the
pre-rename value `ux_review` is still accepted for it), and legacy
single-`mode` requests are normalized to a one-item `modes` list. New plugin
builds always send `modes`.

`design_system_check` was retired on 12 August 2026 and is rejected as an
unknown mode. Old clients must stop sending it. Dedicated external tools own
component, token, spacing, typography, accessibility/theming, and responsive-
system conformance. Pre-handoff retains one bounded hardcode sentinel that
points designers to Lint Roller or Figma's Design Check plugin; it is not a
conformance audit.

**Ask about this file** (`ask_about_this_file`) is a separate product path, not
a sixth review mode. It accepts a plain-language question plus the same
page/selection/custom scope, reads only the evidence needed to answer, and never posts or deletes comments.
The plugin retains its transcript across close/reopen; follow-ups resume the
same backend Agent SDK session while that session remains available.

## Shared request

```json
{
  "modes": ["copy_check", "state_check"],
  "figmaUrl": "https://www.figma.com/design/…?node-id=…",
  "area": "only these top-level frames…",
  "levels": "Blockers and High-Priority",
  "baseline": "Handoff v1",
  "prd": "Optional pasted requirements"
}
```

- `modes` contains one to three focused checks from the table, or exactly
  `pre_handoff_audit`. It is the canonical field for new clients.
- `mode` remains accepted as a legacy one-check alias and is returned only
  when a job has one active check.
- `figmaUrl` and `area` are required for a plugin-started job.
- `levels` is always explicit so a headless run never pauses at the pin gate.
- `baseline` and `prd` are optional and compose with every selected check.
- A check narrows its evaluator, not the canvas scope. Scope is controlled only
  by `area` and the Figma URL.

## Shared evidence

A page read produces one reusable evidence package:

- simplified node tree and frame index;
- text, component/variant, style, token, layout, and annotation data;
- prototype start points, triggers, actions, destinations, reachable screens,
  screens with no outgoing transition, and unreachable screens;
- screenshots requested separately because the Figma image endpoint returns
  binary assets, but reused by every evaluator in the same run;
- optional PRD checklist and baseline diff.

Every multi-check job must reuse this evidence. It must not perform unrelated
full-file reads per profile.

## Mode output contracts

### Flow & hierarchy check

Sections: Hierarchy, Flow, Clarity, Information architecture, Pattern usage.
Each finding contains evidence, user impact, recommendation, severity, and an
anchor. Flow verdicts require prototype evidence; absent evidence is an `Ask`,
not an assertion.

Implemented by `.claude/skills/flow-hierarchy-check/SKILL.md`.

### Simplify

Sections: Steps, Decisions, Input burden, Competing actions, Progressive
disclosure. Each finding follows `current complexity -> user cost -> suggested
simplification -> evidence -> guardrail`. The evaluator reports the main task's
visible screen/action/decision/branch counts when a prototype graph is
available. It must reject reductions that merely hide complexity or remove
safety, recovery, accessibility, or necessary expert control.

Implemented by `.claude/skills/simplify-designs/SKILL.md`.

### Copy check

Every finding contains `Original`, `Suggestion`, and `Why`, plus the applicable
team-profile guideline or glossary term. It covers authored UI strings and agentic
UI chrome; generated conversational examples retain the looser conversational
rules. It does not expand into visual critique.

Implemented by `.claude/skills/copy-check/SKILL.md`.

### State check

Returns screen x state and control x state coverage. State classes are empty,
loading, error, permission denied, disabled, validation, partial results,
timeout/offline, abandonment, success/confirmation, destructive confirmation,
and relevant boundary cases. A missing state is a question unless the PRD,
annotation, or prototype makes the requirement verifiable.

Coverage is only the first half. After the matrices, the evaluator runs a
drawn-state pass over the states that do exist, since an unresolved decision on
a drawn state is far more common than an absent state: loader type, placement,
pending scope within a collection, one-indicator-per-action, the loading →
success/failure terminal path, skeleton-to-content layout stability, error
cause and recovery routing, and validation timing. Cells carry `Unresolved`
alongside `Drawn` / `Missing` / `Not applicable` / `Not verifiable`.

Platform-owned loading — initial page load, button loading, pagination loading
on a standard surface — is suppressed rather than reported, and loading
applicability that depends on unsourced latency becomes an Ask for the number
rather than a finding.

Pinned findings use the concise shared `Issue` / `Suggestion` structure; the
matrices carry the detailed evidence and applicability record.

Implemented by `.claude/skills/state-check/SKILL.md`.

### Pre-handoff audit

Runs all four active profiles over shared evidence with no triage-clean skipping,
deduplicates overlapping findings so one issue produces one pin, reports
coverage per mode, and ends with `READY` or `NOT READY`. `NOT READY` is required
when any unresolved Blocker **or** High-Priority finding stands, or when a PRD
requirement is contradicted. It also posts at most one High-Priority hardcode
sentinel when a visible authored design element has a high-confidence hardcode
signal, excluding hidden content, loose/working material, annotations/spec
frames, and other non-design surfaces. The sentinel asks the designer to run
Lint Roller or Figma's Design Check plugin before handoff.

Implemented by `.claude/skills/handoff-check/SKILL.md`.

### Combined focused checks

A combined focused run returns a short shared summary followed by one labeled
section per selected check, in the order requested. Overlapping findings are
deduplicated, attributed to every check that found them, and post at most one
anchored pin. It does not add any inactive evaluator or a handoff verdict.

## Posting and severity

- The existing four levels remain: Blocker, High-Priority, Medium-Priority,
  Nitpick.
- The plugin's selected level gate applies to every active check.
- Findings tied to a visible node may be pinned. Whole-flow observations stay
  in the plugin result unless a frame/page anchor is appropriate.
- Pre-handoff audit posts a deduplicated finding once, attributed to every mode
  that detected it.
- Existing critique-surface exclusions, anchor validation, prefixing,
  deduplication, and one-finding-per-pin rules apply unchanged.
- Severity also records whether an issue must be resolved before developer
  handoff, is safe with a documented follow-up, or is optional. Blocker and
  High-Priority items must not reach handoff unresolved; Medium items may pass
  with ownership; Nitpicks are acceptable if they reach implementation.
