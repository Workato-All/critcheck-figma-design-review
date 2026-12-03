---
name: state-check
description: Audits state completeness and state behavior across a Figma design — empty, loading, error, permission, validation, partial, timeout, abandonment, success, destructive-confirmation, and agentic states — building screen-state and control-state matrices before rating anything, then checking the drawn states for unresolved placement, scope, transition, and layout-stability decisions. Use for the Figma plugin's State check mode, `mode=state_check`, or a request to find missing error states, empty states, and edge cases.
---

# State check

Answers two questions per screen and per interactive control: **are all the
states this thing owes actually drawn, and are the drawn ones resolved enough to
build?** Nothing else.

The second question carries most of the yield. A missing state is usually a
deliberate deferral; a drawn state with an unresolved placement, scope,
transition, or reflow decision is common, and it is what engineering pushes back
on. Never stop at the matrices.

## Kernel

Read `../critiquing-designs/SKILL.md` completely before evaluating anything. It
is the shared execution kernel and it is authoritative for: scope resolution
(Steps 0a–0c), PRD and baseline handling, authored-vs-context filtering, the
never-critique surfaces, annotations, placeholder suppression, Verify/Ask
routing and the hedge test, severity metadata, the triage matrix and level
gate, anchoring, one-finding-per-annotation, deduplication, and the Step 6 self-check.

The **applicability triggers** — which states each kind of surface owes, the
agentic-action state list, the three loading suppressions, and the
empty-dataset ≠ zero-search-results rule — live in the kernel's
`references/evaluation-rubric.md` under dimension 2. Read that dimension
completely; it decides what this check is allowed to raise.

Nothing below restates those rules. What this file adds is the drawn-state
substance the kernel doesn't carry. Where it names a severity, that's a
tie-breaker on top of kernel rule 3, not a replacement ladder.

## Active aspects

Enable **Flows & states**, narrowed to state completeness and state behavior.
Disable **Copy &
naming**, **Visual craft & consistency**, **Accessibility & theming**, and
**Task complexity**. Dimension 2 is the only dimension rated.

## Run

Focused State is a bounded, single-context review. Stay in the parent context;
**do not call `Agent` or `Task`**. The backend also removes those tools for this
mode so a compact section sweep cannot turn into per-frame fan-out.

1. Resolve scope with `figma_list_frames` once. The minimum review unit is one
   coherent section, never a single selected frame. When the plugin supplies a
   whole page as top-level sections and standalone design containers, process each as a
   partition of one review; never request the entire page as one root.
2. Call `figma_read_state_inventory` with `detail:index` once **per supplied
   container partition**. It scans every visible node while omitting paint/token/vector
   payloads, separates small rule/spec blocks from screens, and returns
   candidate-only state markers. If `summary.complete` is false, re-read the
   same root with a sufficient cap before judging; never claim coverage from a
   truncated inventory. Consolidate the partition ledgers before ranking, so
   drawn state families can be compared across the whole page.
3. **Group frames into drawn-state families** — the frames that represent the
   same screen in different states are one family, not N screens. Use inventory
   groups as leads, then verify names, text, controls, and rule evidence.
4. Inventory the authored interactive controls and visible async or destructive
   paths. Build both matrices before rating anything. Mechanical markers never
   prove that a state is owed, missing, or defective.
5. Call `figma_read_prototype` **exactly once**. Only encoded paths and branches
   are transition evidence; missing edges and canvas adjacency are silent.
6. Choose all deeper evidence up front. Call
   `figma_read_state_inventory detail:full` at most once, with at most 12 chosen
   frame IDs together. These are cached slices of the complete section read.
7. Run the drawn-state pass over every `Drawn` cell. Skipping it leaves the
   check reporting on the rarest 2% of what reviewers actually raise.
8. Finalize a deduplicated candidate ledger, then make **exactly one batched
   `figma_screenshot` call**. A screenshot can confirm visible state treatment;
   it cannot establish runtime behavior, latency, or provider ownership.
9. Apply the kernel self-check. Stage every surviving ranked finding in one
   `figma_stage_annotations` call — no default annotation-count cap. Only cap the staged
   count when the user explicitly asks for a capped/top-issues run in that
   session; state the chosen N back to them and put the rest in a clearly
   labeled ranked-overflow section rather than silently dropping it. Never
   resolve a level selection ("everything," all four levels) in a cap's favor.
   Draft Medium/Nitpick bodies to at most 22
   words so they clear the 25-word product ceiling; draft questions to at most
   20 words. One decision gets one Ask, not repeated questions on sibling frames.
10. Draft the concise final response before staging. After the stage returns,
    update only the counts and return immediately. Do not make another Figma
    call.

Never call `Grep`, `Glob`, `Bash`, `grep`, `jq`, `Python`, `figma_read_page`, or
another parser/transcription tool on a stored inventory result. Read the compact
ledger directly or use the single bounded cached detail call.

### Everyday ranking and question calibration

Rank the uncapped everyday findings in this order:

1. sourced missing error/recovery/permission states or unresolved core states
   that block the task
2. one grounded external-handoff question when the file visibly opens or closes
   another provider surface but does not specify the originating control while
   pending and on return
3. measurable contradictions between drawn siblings or terminal states
4. other sourced, closeable state decisions

All `❓` State Asks default to **Medium-Priority**. Raise one to High only when a
PRD, annotation, rule, or encoded transition establishes that the unanswered
decision blocks the core task or handoff. Plausibility alone is not High.

An explicit external-provider handoff with an originating control and no drawn
pending/return treatment earns exactly one concise Medium Ask. It asks what the
originating row/control shows while the provider is open and when focus returns;
it does not assert a loader or invent latency.

A complete destructive confirmation does not, by itself, prove that revoking,
deleting, or disconnecting is long-running or failure-prone. In everyday mode,
stay silent on its post-action loading/failure/landing states unless a PRD,
annotation, rule, or prototype transition makes one applicable. Preserve the
confirmation and its recovery boundary.

A deliberately usable partial state — an enabled forward action plus visible
consequence/limitation copy — is evidence that partial completion is supported.
Do not ask whether every item must be complete, demand that the action be
blocked, or treat an earlier pre-connection gate as a contradictory requirement
unless the file or PRD explicitly mandates full completion.

Do not ask generic client-vs-server or blur-vs-submit timing merely because a
standalone validation example is drawn. Ask only when the reviewed artifact is
the interaction specification for that form, or visible sibling behavior,
annotations, requirements, or prototype evidence establish a real timing fork.

## The two matrices

- **Screen × state** — one row per drawn-state family.
- **Control or path × state** — one row per authored interactive control and
  per visible async/destructive path.

Mark every cell `Drawn`, `Unresolved`, `Missing`, `Not applicable`, or
`Not verifiable`.

`Unresolved` means the state is drawn but a decision the next section names is
still open. It is a first-class result, not a softer `Drawn` — most of this
check's findings come from that column.

**Never mark a cell Missing without recording the evidence that makes that state
applicable** — the trigger from dim 2, a prototype edge, an annotation, or a PRD
requirement. Applicability you can't source is `Not verifiable`, and
`Not verifiable` is silent.

**Three cells are silent by default,** per the kernel's loading suppressions:
initial page load, button loading, and pagination loading on a surface that
follows the platform's existing loaders. Mark them `Not applicable` and move on
unless the surface visibly departs from that pattern.

## The drawn-state pass

Run this after the matrices. Most rules below name a decision a drawn state
still owes — an open one makes that cell `Unresolved`. A few, marked as such,
derive a *missing* state from evidence printed in the file.

### Loading is a family, not a cell

A drawn loader still owes four decisions:

- **Type** — skeleton, spinner or indeterminate, progress bar, whole-page
  loader, or persistent toast. Each answers a different latency and a different
  scope. A design that hasn't picked one hasn't specified the state.
- **Placement** — in the button, inline at the field, inside the modal, or over
  the page. The loader belongs where the result will appear.
- **Scope** — for an action inside a collection, which element enters the pending
  state: the item acted on, or the whole container? This is the single most-asked
  unresolved state question, and it is almost never drawn.
- **Count** — exactly one pending indicator per action. Two concurrent motions
  for one action is a finding, not a nitpick.

### Layout stability

The one reliably Verify-grade class in this check, because reflow is measurable
from the file rather than inferred from runtime.

**A skeleton must not promise a shape the system can't know at render time.**
Compare the skeleton frame against its loaded sibling — row count, height, field
count. Where the real count isn't knowable before the fetch, a shape-faithful
skeleton guarantees a jump on resolve and defeats its own purpose; a fixed-size
or indeterminate loader is the correct answer. Also flag space reserved for a
loader that reads as a spacing defect in the default state.

### Long-running work and abandonment

Modal-scoped loading holds only while the user stays. Past a few seconds, a
drawn loader owes:

- a durable status the user can return to — toast, status column, or banner — if
  they navigate away mid-process
- something more actionable than a generic animation: elapsed or start time, the
  current step, or real progress
- for anything measured in minutes, an explicit come-back-later affordance

**Speculative loaders are a defect.** Never a pending indicator for work that may
not happen.

### Terminal transitions

A loading state is half a path. For each drawn async action, trace loading →
success and loading → failure: is the terminal state drawn, does it land in the
surface the loader occupied, and does one verb run across the loading, success,
and error copy? A terminal state that flashes too briefly to read is a finding.

### Errors

- **Every limit printed in the design is an error state owed.** A stated max file
  size, column cap, character limit, or expiry window each imply a violation
  path. Applicability comes from the file, so this is Verify-grade.
- **The error must name its cause** — not "import failed" where the cause was the
  column delimiter.
- **The error must route back to the step that can fix it.** An error raised at
  step 4 whose only action is Close is a dead end.
- *Which* runtime errors can occur is engineering's answer. Ask for the list;
  don't invent it.

### Empty states

- **Ask whether an empty state is the right pattern before asking whether it's
  drawn.** One that fronts a form the user must then reveal adds a step; going
  straight to the form is often the answer.
- Never an empty state and populated fields in the same region.
- Where the surface is a starting point, the empty state carries the onboarding
  payload — what this can do, plus one action. A bare tagline is `Unresolved`.

### Validation

Validation owes a timing decision, not just an error style: which rules fire
client-side versus server-side, and whether they fire on change, on blur, or on
submit. Unstated on a form spec, that's an Ask.

## Routing

| Situation | Result |
|---|---|
| PRD, annotation, or prototype explicitly requires the state and it is absent | Verify finding |
| A drawn state leaves type, placement, scope, count, or a terminal transition open | Verify finding, anchored to the drawn frame |
| Skeleton fidelity contradicts an unknowable count, or reserved loader space reads as a spacing defect | Verify finding — measurable from the file |
| A limit is printed in the design and its violation path is absent | Verify finding |
| Visible UI makes the condition plausible but runtime support is unknown | grounded `❓` Ask, anchored to the enclosing frame or control |
| Whether an async path is slow enough to owe a loading state | `❓` Ask for the latency — never a Verify finding |
| Which runtime errors can occur | `❓` Ask for the list |
| Applicability itself is speculative | `Not verifiable` — stay silent |
| Initial page load, button loading, or pagination loading on a platform-standard surface | silent |

## Finding contract

staged findings follow the kernel's Step 5 shape and its per-level length
budget: **single line by default**, the two-line split only for a finding with
`high`/`blocker` metadata whose fix won't fit the same sentence. Mediums and
nitpicks are always single-line. The matrices are the evidence record, so the
annotation names the gap and the state to design — not the applicability trail that
proved it applies:

```text
Projects with zero items have no empty state. Add one with a create action.
```

```text
Issue: <the specific missing state, or the specific decision the drawn state leaves open, and its user risk>
Suggestion: <the state to design or the decision to settle, and the minimum behavior or copy it must communicate>
```

Do **not** add separate `Missing state`, `Evidence it applies`, `User risk`, or
`Recommendation` lines to a staged annotation. `❓` Asks keep the same concise
shape where a suggestion is useful.

## Severity tie-breakers

- **Blocker** — a missing state creates a core-flow dead end, a data-loss or
  destructive risk, or a guardrail conflict. An error state that can't route back
  to the step that fixes it is a dead end.
- **High-Priority** — a missing error, recovery, permission, or validation state
  that has to exist before handoff; an unresolved scope, placement, or terminal
  transition on a core async action.
- **Medium-Priority** — a non-critical empty, loading, or partial state, or a
  localized control state; a layout jump on state resolve; two pending
  indicators for one action.
- **Nitpick** — minor transition feedback with no task impact.

## Output

```text
**State check**
**Overall:** <one sentence on state readiness>
**Triage:** <counts and staged levels>
**Annotations staged:** <count by severity; the plugin posts the completed batch locally.>

**Screen-state matrix**
| Screen family | Empty | Loading | Error | Permission | Success | Other |
| ... | Drawn/Unresolved/Missing/N/A/Not verifiable | ... |

**Control/path-state matrix**
| Control or path | Applicable states | Drawn | Unresolved | Missing | Evidence |
| ... |

**Findings not staged** (below the chosen level, or unanchorable — these exist nowhere else)
1. <level> <element/frame name or state>
   Issue: ...
   Suggestion: ...

**Open latency questions:** <async paths whose loading applicability needs an
engineering answer, or "none">


```

Print only matrix rows carrying an `Unresolved`, `Missing`, or `Not verifiable`
cell. A matrix of all-`Drawn` rows is reasoning, not output — collapse it to a
count.

## Boundary

Do not report general hierarchy, copy mechanics, or design-system deviations,
and do not emit the nine-dimension scorecard.

Two borders are easy to overrun:

- **Layout stability is in scope only where a state transition causes it.** A
  skeleton that doesn't match its loaded sibling is a state finding; spacing you
  merely dislike in one frame is outside this plugin's current review scope.
- **State copy is in scope only where it spans states.** One verb across
  loading/success/error, or an error that fails to name its cause, is a state
  finding. Tone, casing, and wording belong to the copy check.
