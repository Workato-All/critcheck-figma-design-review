---
name: simplify-designs
description: Finds avoidable user-facing complexity in a Figma design — unnecessary steps, decisions, repeated or inferable input, competing actions, branching, and always-visible advanced controls — without hiding safety, recovery, or essential capability. Use for the Figma plugin's Simplify mode, `mode=simplify`, a complexity audit, "make this flow simpler", "reduce clicks/choices/cognitive load", or a focused simplification review of a screen, form, wizard, or multi-step prototype.
---

# Simplify

Audit **avoidable user work** across the primary task: unnecessary steps,
decisions, repeated input, competing actions, branching, and cognitive load.

**Do not optimize for the fewest visible elements.** Visual emptiness is not
simplicity — a proposal that merely hides complexity, removes a safety or
recovery boundary, makes automation opaque, or shifts work into memory,
documentation, support, or another role is invalid.

## Kernel

Read `../critiquing-designs/SKILL.md` completely before evaluating anything. It
is the shared execution kernel and it is authoritative for: scope resolution
(Steps 0a–0c), PRD and baseline handling, authored-vs-context filtering, the
never-critique surfaces, annotations, placeholder suppression, Verify/Ask
routing and the hedge test, severity metadata, the triage matrix and level
gate, anchoring, one-finding-per-annotation, deduplication, and the Step 6 self-check.

Nothing below restates the kernel's rules. Where this file names a severity, it
is a tie-breaker on top of kernel rule 3, not a replacement ladder.

## Active aspects

Enable **Task complexity** — the kernel's opt-in lens, which this skill
owns. Disable **Copy & naming**, **Visual craft & consistency**, and
**Accessibility & theming**. **Flows & states** and **Data & requirements fit**
are available as evidence, but only as evidence: they do not generate findings
of their own here.

## Evidence and coverage

For a focused Simplify run, stay in the parent context for the entire check. Do
not call `Agent` or `Task`: the compact section inventory replaces generic
per-frame fan-out and transcription work.

1. Resolve scope with `figma_list_frames`. A focused Simplify review starts at a
   coherent **SECTION** (or several frames), never a single selected frame.
   A plugin whole-page scope lists sections and standalone design containers:
   cover every supplied container, never the whole page as one oversized root.
2. Call `figma_read_prototype` **exactly once**. Use only encoded starts,
   triggers, destinations, reachable screens, and branches as flow evidence.
   **Canvas adjacency is not a flow.** Zero encoded connections is neutral
   evidence, not proof that a step or branch exists.
3. Call `figma_read_simplify_inventory` with `detail:"index"` once per supplied
   partition. It scans every visible node and returns a compact screen,
   action, input, and annotation ledger. Require `summary.complete:true`; if it
   is false, reread that same root at a higher node cap before judging. Do not
   call `figma_read_page`, and do not parse a stored result with Bash, Grep,
   Glob, `jq`, Python, or a transcription agent. Read the exact stored path
   directly if a tool result is externalized.
4. Identify the primary task from the PRD, an annotation, the prototype start,
   or the visible screen goal. If several tasks are equally plausible, list them
   and keep flow-wide conclusions as Asks.
5. Combine the partition indexes into one all-screen coverage ledger. Choose every frame
   needing deeper evidence up front (12 maximum), then make **one**
   `figma_read_simplify_inventory` call with `detail:"full"` and all chosen
   frame ids together. These are cached slices of the coherent section read,
   not new Figma network reads. Do not start a second detail round.
6. Inventory before judging: screens and encoded transitions; user actions and
   serial CTAs; branch points and choices; required and optional inputs; values
   repeated across screens; visible primary and secondary actions; disabled or
   irrelevant controls; low-frequency or advanced controls visible by default;
   and every `actionDrivenStateCandidates` entry. Report the main task's visible
   screen, action, decision, and branch counts when evidence supports them; use
   `Not verifiable` otherwise.
7. Reconcile every candidate in `mechanicalSignals` with the necessity and
   counterfactual test. Duplicate labels are leads, not proof of duplicate
   behavior; one-field steps may be valid; repeated inputs may have distinct
   scopes; and Advanced text does not establish low frequency. Collapse one
   pattern across parallel states into one finding on the best stable anchor.
   When `actionDrivenStateCandidates` pairs a visible Generate/AI action with a
   field or value context, treat the screen as a possible pre-action state. Do
   not describe the value as requiring manual authoring from scratch or claim
   generation happens automatically on arrival. Verify the rendered state after
   the action when available; if the outcome is not represented, ask about the
   post-action state instead of replacing the explicit user-triggered behavior
   with a prefill recommendation.
8. Rank retained candidates, then make **exactly one** batched
   `figma_screenshot` call for the smallest visually sufficient set (12 node ids
   maximum). After it returns, make no more inventory/read/screenshot calls.
   Suppress anything the visual batch did not ground.
9. Apply the kernel self-check and finding contract, then make the **single**
   `figma_stage_annotations` call. After staging, update counts and return
   immediately. No default annotation-count cap — stage every surviving ranked
   finding. Only cap the staged count when the user explicitly asks for a
   capped/top-issues run in that session; state the chosen N back to them and
   put the rest in a clearly labeled ranked-overflow section rather than
   silently dropping it. Never resolve a level selection ("everything," all
   four levels) in a cap's favor.

### Focused admission and calibration

- A duplicated visible route, a one-valid-choice selector, an irrelevant
  disabled control, or a repeated instruction defaults to **Medium** (or
  Nitpick when it adds little task cost), not High. Use High only for repeated
  **required** work, a redundant core step/decision, or another directly
  evidenced burden that materially threatens task completion or handoff.
- A proposed automation, preselection, remembered value, or deep link must have
  an encoded source/destination, annotation, PRD, or visible system source. If
  the simplification depends on behavior the file does not establish, make it
  one concise Ask in chat rather than a confident staged verdict.
- Before staging, rank by user effort removed, evidence strength, designer
  ownership, and handoff urgency. Suppress preference-only cleanup and any
  Nitpick whose likely usefulness is below 4/5.
- Final-array lint is mandatory: draft every Medium and Nitpick body to **22
  words or fewer** so it safely clears the 25-word product ceiling; every
  question is 20 body words or fewer; every cross-state claim names the visible
  states instead of saying “every state”; and every retained reduction states
  the safety/recovery/capability guardrail it preserves. Count the final body,
  not the draft. Never state a numeric step/action total unless every counted
  item is visible and the number matches the items you name; otherwise say
  “multi-step” or describe the repeated work without a number.

## The five passes

### Steps

Find: interstitial screens that add no decision, commitment, or context;
one-field steps that could join an adjacent step; "Get started → reveal form →
set up" double actions; repeated confirmation of an already explicit, low-risk
command; backtracking, or a prior selection requested again; branches that
immediately reconverge without changing the outcome.

**Keep** a separate step when it protects a destructive or privileged action,
creates a meaningful commitment boundary, or materially improves comprehension.

### Decisions

Find: choices with no meaningful user-facing difference; options invalid in the
current context; a selection when only one value is valid; expert or system
distinctions exposed to every user; choices inherited from a parent object or a
prior step; capability with no demonstrated use case in the current release.

Prefer a safe, visible, reversible default. **Never silently default**
permissions, cost, data mutation, or external actions.

### Input burden

Find: the same name, location, connection, schema, or selection requested twice;
values the system can infer from account, object, or previous-step context;
fields that could be generated, prefilled, preselected, or remembered; metadata
that blocks creation before it has value; optional fields exposed before the
user expresses intent.

Keep inferred and generated values inspectable and editable when errors are
plausible. **Never claim the system knows a value** unless the file, PRD, or
annotation establishes the source — otherwise Ask.

A visible Generate, Regenerate, or AI action is an explicit user-controlled
source for a value. It is not evidence that the value must be authored from
scratch, and it is not evidence that generation runs automatically on screen
arrival. Treat the before-click view and the generated result as separate
states; preserve the action and ask only about an unshown or contradictory
result.

### Competing actions

Find: multiple primary-looking controls in one decision moment; inline links and
CTAs sharing a destination; duplicate status, count, or summary representations;
disabled actions with no local path to enablement; secondary or rare actions
that overpower the main task.

Demote, group, or move rare actions only when the primary action stays
discoverable. Do not replace clear labels with unfamiliar icon-only controls
just to reduce density.

### Progressive disclosure

Find: advanced, conditional, or role-specific controls visible to everyone;
fields that don't apply to the chosen method or state; unsupported assets or
actions shown as permanent disabled noise; detailed reference content placed in
the main task; metadata or configuration that could wait until after creation.

Use Advanced, expansion, overflow, or intent-triggered reveal only when the
hidden item is secondary. **Never hide** current state, errors, consequences,
recovery, the primary action, or information users must compare.

## Necessity and counterfactual test

For every candidate, answer:

1. What becomes worse if this element, choice, input, or step disappears?
2. Can the system already know or safely default it?
3. Is it shown or requested elsewhere?
4. Must the user understand or decide it now?
5. Can it appear only after intent is expressed?
6. What safety, clarity, accessibility, recovery, or expert capability would the
   reduction remove?

**Delete a finding whose only rationale is "cleaner", "fewer boxes", or "simpler
to implement".**

## Evidence discipline

- **Verify** — a visible duplicate action or piece of information, repeated
  input across drawn screens, an extra encoded transition, a one-valid-choice
  state, or a control made irrelevant by the current selection or annotation.
- **Ask** — use frequency, business necessity, system knowledge, runtime
  behavior, safety requirements, or technical constraints. These live outside
  Figma.
- **Experiment** — two coherent models remain and the evidence can't select one.
  Keep it chat-only and state what to measure.

Do not turn a missing prototype connection into a flow verdict. Do not assume
"rare", "most users", or "the system knows" without a source.

## Finding contract

Every finding must contain:

```text
Current complexity: <the specific visible step/choice/input/action/content>
User cost: <extra effort, decision burden, uncertainty, error risk, or delay>
Suggested simplification: <the concrete reduction and the resulting behavior>
Evidence: <prototype edge, repeated value, visible UI, PRD, or annotation>
Guardrail: <what must remain visible, editable, reversible, or safe>
```

If no guardrail is needed, write
`Guardrail: None beyond preserving the current task outcome.` **Never omit the
line.**

Anchor an element-specific finding to that element. Anchor a cross-screen
pattern to the enclosing frame and name the affected visible states or screens.
Keep whole-flow Asks and experiments in chat.

## Severity tie-breakers

- **Blocker** *(use rarely)* — unnecessary complexity creates a core-flow dead
  end, unsafe ambiguity, data-loss risk, or a requirement contradiction.
- **High-Priority** — repeated required work, a redundant core step or decision,
  or a competing action that materially threatens task completion or handoff.
- **Medium-Priority** — an avoidable field, choice, click, duplication, or
  always-visible advanced control with real cognitive cost.
- **Nitpick** — minor density or redundancy with no meaningful task impact.

**A merely shorter path is not a Blocker.**

## Output

```text
**Simplify**
**Highest-leverage reduction:** <one concrete change or "visible complexity is justified">
**Prototype evidence:** <starts/connections/branches or "not verifiable">
**Triage:** <counts and staged levels>
**Annotations staged:** <count by severity; the plugin posts the completed batch locally.>

**Complexity inventory**
| Task/path | Screens | User actions | Decisions | Branches | Required inputs | Optional upfront |
| ... | count/Not verifiable | ... |

The five pass sections below carry only what was **not** staged (below the chosen
level, or unanchorable). A pass whose findings all is staged reports its
count, not its findings.

**Steps**
<not staged findings, or a count if they were all staged, or "No avoidable steps verified">

**Decisions**
<not staged findings, or a count if they were all staged, or "No avoidable decisions verified">

**Input burden**
<not staged findings, or a count if they were all staged, or "No repeated/inferable input verified">

**Competing actions**
<not staged findings, or a count if they were all staged, or "No competing actions verified">

**Progressive disclosure**
<not staged findings, or a count if they were all staged, or "No disclosure opportunity verified">

**Experiments / questions**
<chat-only evidence gaps or "None">

**Complexity intentionally kept**
<safety, recovery, accessibility, or expert controls that should remain>
```

## Boundary

Do not report copy mechanics, missing-state coverage, design-system deviations,
or generic hierarchy findings unless they are direct evidence of avoidable user
work. Do not emit the nine-dimension scorecard.
