---
name: flow-hierarchy-check
description: Evaluates a Figma design for hierarchy, flow, clarity, information architecture, requirements fit, and pattern usage — the broad UX profile, without the mechanical copy sweep or retired design-system audit. Use for the Figma plugin's Flow & hierarchy check mode, `mode=flow_hierarchy_check`, or a request for a general design/UX review of a screen, section, or multi-screen flow.
---

# Flow & hierarchy check

The broad UX profile: does this design put the right things in the right places,
in the right order, connected in a way a user can actually complete? Judgment
dimensions only — the mechanical copy sweep is owned by `copy-check`, while
design-system auditing is retired from this plugin. Neither runs here.

## Kernel

Read `../critiquing-designs/SKILL.md` completely before evaluating anything. It
is the shared execution kernel and it is authoritative for: scope resolution
(Steps 0a–0c), PRD and baseline handling, authored-vs-context filtering, the
never-critique surfaces, annotations, placeholder suppression, Verify/Ask
routing and the hedge test, severity metadata, the triage matrix and level
gate, anchoring, one-finding-per-annotation, deduplication, and the Step 6 self-check.

Nothing below restates those rules. Where this file names a severity, it is a
tie-breaker on top of kernel rule 3, not a replacement ladder.

## Active aspects

Enable **Flows & states** and **Data & requirements fit**. Disable **Copy &
naming**, **Visual craft & consistency**, **Accessibility & theming**, and
**Task complexity**.

Dimensions rated: **1** (hierarchy and layout reading order only — not spacing,
type, or token precision), **2**, **3**, **4**, **6**, and **9** on multi-frame
runs. Dimensions 5, 7, and 8 are not rated here.

Copy check and the kernel's Step 3d style sweep **do not run**. A copy or token
problem that is genuinely load-bearing for a hierarchy or flow finding may be
cited as evidence inside that finding — it never becomes a finding of its own.

## Run

For a focused Flow run, stay in the parent context for the entire check. Do not
call `Agent` or `Task`: a compact section inventory replaces generic per-frame
fan-out. Combined checks and Pre-handoff follow their own orchestration
contracts.

1. Resolve scope with `figma_list_frames`. A focused Flow review starts at a
   coherent **SECTION** (or several frames), never a single selected frame.
   A plugin whole-page scope lists sections and standalone design containers:
   cover every supplied container, never the whole page as one oversized root.
2. Call `figma_read_prototype` **exactly once** after the frame index. A section
   URL returns a section-scoped graph while retaining destinations outside the
   section on their edges. Reuse it for every flow verdict. **Canvas adjacency is not a flow.**
   Zero encoded connections is neutral evidence, never a confident
   broken-flow finding.
3. Call `figma_read_flow_inventory` with `detail:"index"` once per supplied
   partition. It scans all screens and returns compact text/control previews
   plus every annotation. Require `summary.complete:true`; if false, reread that
   same root at a higher node cap before judging. Do not parse a stored result
   with Bash, Grep, Glob, `jq`, Python, or a transcription agent. Read the exact
   stored path directly.
4. Combine the partition indexes into one all-screen coverage ledger. Choose every frame
   needing deeper evidence up front (12 maximum), then make **one**
   `figma_read_flow_inventory` call with `detail:"full"` and all chosen frame ids
   together. These are cached slices of the coherent section read, not new Figma
   network reads. Do not start a second detail round. If more than 12 frames look
   uncertain, prioritize contradictions, blocked/recovery states, task-critical
   setup, information hierarchy, and cross-screen comparisons; suppress any
   lower-confidence remainder rather than pretending it was verified.
5. Walk dimensions 1, 2, 3, 4, 6, and 9 in the rubric's priority order. Dim 4
   carries the PRD lens when a PRD was supplied. Every screen gets an internal
   **stage / ask / suppress-with-reason** disposition. Compare screen families
   across the complete index; repeated names, states, and canvas positions are
   leads, not evidence of a transition or defect. Reconcile every entry in
   `mechanicalSignals.actionStateContradictionCandidates`: verify that the
   named control visibly remains enabled/rest while copy in the same stable
   anchor explicitly says that exact action cannot be completed. If verified,
   report one High internal contradiction on the supplied `anchorNodeId`.
   Existing edit/fix recovery suppresses a missing-recovery finding, but it does
   not resolve the enabled-action contradiction. The signal itself is a lead,
   so suppress it when the screenshot does not show both sides. Reconcile every
   entry in `mechanicalSignals.redactionChromeCandidates`: inspect the supplied
   terminal-state markers and every breadcrumb/header text in one screenshot.
   If persistent chrome still exposes the removed subject while the terminal
   title/list masks that same subject, report one High leak on the exposed chrome
   node. Generic navigation labels are context, not leaks, and the signal alone
   never proves which text is sensitive. Reconcile every
   entry in
   `mechanicalSignals.blockedRecoveryCandidates`: use the full slice and
   screenshot to decide whether the task is actually blocked and whether a
   usable recovery action exists. The signal itself proves neither. When the
   empty state applies to the currently selected location, the final action is
   disabled, and no create/import action exists for that location, changing the
   selector to a different location does **not** recover the current-location
   task: report the task block as High. Reconcile
   every entry in
   `mechanicalSignals.differingDestructiveConfirmationVariants`: compare the
   paired descriptions. If they imply different behavior and the actual
   consequence is not sourced, emit exactly one medium-severity `❓` question;
   do not choose a winner. Then reconcile every entry in
   `mechanicalSignals.consequenceSensitiveConfirmations`: compare the full
   consequence promise across related destructive confirmations. When variants
   make different promises and actual product behavior is not sourced, emit
   exactly one medium-severity `❓` question asking which consequence is true;
   never choose or invent the behavior.
6. Finish the admission ledger and rank findings before rendering. Make
   **exactly one** batched `figma_screenshot` call for the smallest set of
   frames/nodes that visually covers retained candidates (12 node ids maximum).
   After it returns, make no more inventory/read/screenshot calls. Suppress
   anything the visual batch did not ground. Figma REST can omit text flattened
   into images or deeply nested instance renderings, especially table rows and
   filter chips. The screenshot may therefore admit at most two new findings
   only when their complete evidence is directly visible and self-contained;
   they must pass the same admission ledger and cannot rely on inferred runtime
   behavior. One high-value case is an active property filter whose visible
   matching rows mask that property as blank/dash: when an annotation or sibling
   state shows the masking is intentional, ask once whether inclusion remains
   comprehensible or needs an explanation. This is a medium-severity `❓`
   question unless sourced evidence shows that the ambiguity blocks a core
   task. Never demand that intentionally removed values be restored.
7. Apply the kernel's self-check and final-array lint, then call
   `figma_stage_annotations` **exactly once** with the complete final draft
   array. This is a local safety pass, not another Figma read. If an item is
   rejected, report it without replacing it or starting another evidence round.
   Temporal membership drafts may carry `temporal_evidence` only when they cite
   an exact annotation (with its node id) or exact PRD quote; visual/canvas order
   is not a basis. Exact numeric reconciliation drafts likewise carry
   `numeric_evidence` with an exact annotation or PRD quote that owns the value;
   apparent mockup arithmetic is not a basis. Staging leaves the Figma file
   unchanged; the plugin applies pending annotations only after an explicit user
   action. After staging, update counts and return immediately. No default annotation-count cap — stage every approved ranked finding. Only cap the staged count when the user
   explicitly asks for a capped/top-issues run in that session; state the
   chosen N back to them and put the rest in a clearly labeled ranked-overflow
   section rather than silently dropping it. Never resolve a level selection
   ("everything," all four levels) in a cap's favor.

### Focused Flow admission rules

- A visible contradiction between an action/state and copy or an annotation is
  Verify evidence. Cite the visible elements or the annotation in the annotation.
- In a removed, purged, or redacted state, an identifier that remains visible in
  a breadcrumb or other chrome while the list/title masks the same field is a
  High retention/privacy contradiction. Remove or mask the leaked identifier;
  never resolve the mismatch by restoring purged content elsewhere.
- Temporal/spatial words such as `earlier`, `later`, `above`, and `below` can
  describe a subset or boundary. Visible content before a retention marker may
  be newer retained content. Do not claim a contradiction or require deletion
  unless the evidence explicitly places each visible item inside the removed
  set. Do not reposition a retention/temporal marker based only on canvas order;
  moving it requires sourced chronology or explicit removed/retained membership.
  Route genuine uncertainty to one Ask; High requires sourced membership.
- Missing or ambiguous behavior with no encoded transition/requirement is one
  medium-severity `❓` Ask, never a confident defect. Questions default to
  Medium; promote one to High only when sourced evidence shows that the
  unresolved decision blocks a core task. Collapse the same unknown across
  variants into one question.
- A missing recovery action is High only when the visible state blocks the task
  and no usable recovery is present. When both are true it **is High**, not
  Medium: the designer cannot safely hand off a task-blocking dead end. If
  recovery exists, suppress the finding. A route that abandons the selected
  object/location is not recovery for completing the same scoped task.
- Placeholder values, generated AI content, default component internals,
  annotations/spec furniture, and retired responsive/design-system concerns are
  not Flow findings. Authored interaction/state exemplars inside a spec frame
  may still be comparison evidence—and the only stable anchor for a behavior
  question—when the finding concerns represented product behavior rather than
  the spec's labels or furniture.
- Numeric counts, dates, names, URLs, and generated prose that differ across
  parallel mockup states are presumed illustrative demonstration data. Suppress
  them completely—even as questions—unless a PRD, annotation, or visible
  computation rule makes the designer own the exact value. The surrounding
  instruction, chrome, safety treatment, or interaction remains reviewable.
- A generic query control such as `Period: Last 30 days` names the current
  filter range, not a lifecycle policy's 90-day retention period. Do not ask
  whether the two durations are the same concept unless an annotation or PRD
  explicitly links the control to retention enforcement.
- A page title and its empty-state heading may intentionally repeat the same
  terminal-state message. Repetition alone is not a Flow or hierarchy defect;
  do not replace either with an illustrative ID, date, or other sample value.
  Retain a finding only when the repetition causes a concrete navigation or
  task-comprehension failure.
- Copy mechanics and terminology cannot leak into standalone Flow output unless
  the exact wording materially blocks comprehension or creates a behavioral
  contradiction.
- Medium/Nitpick false positives are worse than misses. Keep preference-only
  layout advice out; hierarchy needs a concrete task-priority consequence.

### Flow-specific final-array checks

Immediately before the single staging call, check every draft:

- **Temporal boundary:** no draft treats visual order alone as proof that an
  `earlier`/`later` subset is still present or missing, or repositions a
  temporal marker without sourced chronology or membership. Any surviving
  temporal-membership draft includes exact `temporal_evidence`; otherwise the
  local validator must reject it.
- **Boundary:** suppress naming, grammar, terminology, responsive, token,
  spacing, accessibility, and default-component findings unless they are
  load-bearing evidence inside one genuine Flow finding.
- **Placeholder:** no demonstration-value discrepancy survives without an
  explicit ownership source. Any surviving exact count reconciliation includes
  exact `numeric_evidence`; otherwise the local validator must reject it.
- **Severity:** a task-blocking state with no visible recovery is High. High and
  Blocker otherwise require concrete user/business impact, strong evidence,
  handoff urgency, and designer ownership. Questions default to Medium and may
  be High only with a sourced core-task block; when uncertain, choose the lower
  level.

## What this check looks for

- **Hierarchy** — does the visual weight match the actual priority of the task?
  Is the primary action the most prominent thing on the screen?
- **Flow** — evidenced starts, triggers, destinations, branches, and reachable
  screens. `screensWithoutOutgoingTransitions` is a neutral evidence list: a
  terminal success screen may correctly have no exit, so it becomes a finding
  only when the intended task visibly needs a next or recovery action.
- **Clarity** — can a user tell what this screen is for, what it wants from
  them, and what happens next, without prior context?
- **Information architecture** — grouping, ordering by priority rather than
  alphabetically, elements living where users expect them.
- **Requirements fit** — each in-scope frame against the PRD checklist, when one
  was read.
- **Pattern usage** — does this solve a solved problem the way the rest of the
  product solves it? Divergence from an established pattern with no stated
  reason.

## Boundary

Do not report copy mechanics, terminology, spacing/type/token deviations,
contrast, or missing-state matrices — those are other checks, and reporting them
here produces duplicate annotations when several checks run together. Do not turn a
missing prototype connection into a flow verdict.

## Output

The kernel's standard output format, with the scorecard showing only the rated
dimensions:

```text
**Scorecard**
🟢/🟡/🔴 Visual & layout craft (hierarchy only)
🟢/🟡/🔴 Interaction, behavior & states
🟢/🟡/🔴 Information architecture & placement
🟢/🟡/🔴 Data accuracy & feasibility
— Naming & terminology (copy check)
🟢/🟡/🔴 Pattern consistency
— Accessibility & theming (out of plugin scope)
— Responsive behavior (out of plugin scope)
🟢/🟡/🔴 Cross-screen consistency & flow  (multi-frame only)
```

Open with the kernel's leading line: the one thing you'd block on.
