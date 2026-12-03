---
name: critiquing-designs
description: Reviews a product design from a Figma link and stages evidence-grounded annotations for the Figma plugin to apply. Uses the shared review workflow, the selected Flow, Simplify, Copy, or State lens, and the adopter's team profile. Use for a design critique, UI or UX review, pre-handoff check, or review of changes since a baseline. Accessibility and design-system conformance audits are out of scope.
---

# Purpose

Critique a design the way a strong product-design team critiques each other in Figma: question-led, impersonal, anchored to a specific element, with a stated reason and (when possible) a reference to an existing pattern. This skill is the **judgment layer** behind a paste-a-link → check-the-page → stage-annotations flow. The rubrics encode nine evaluation dimensions (eight per-screen + one cross-screen) and nine critique-quality standards; the project's **team profile** (below) supplies any house standards, voice, and terminology. The goal is feedback an experienced reviewer on your team would leave and that the designer can act on and close.

Figma's built-in [Check designs feature](https://help.figma.com/hc/en-us/articles/39592284074263-Check-designs-in-Figma) covers common design-system checks, including hard-coded values and library mismatches, so conformance auditing is outside this skill's scope.

# Three rules that govern everything

**1. Verify vs Ask: where each finding goes.** Decide per-finding with one test: *can the answer be found in the Figma file itself?*

| Finding | Test | Goes where |
|---|---|---|
| **Verify** | Evidence is in the file (geometry, color, tokens, text, structure) → reach a verdict | Staged annotation on the node (verdict voice) |
| **Ask, tied to an element** | Answer is outside the file but the question is anchored to a specific node (e.g. "is this ID backend-generated?") | Staged annotation, **led with `❓` and phrased as a question** |
| **Ask, not tied to a node** | Whole-screen scope, release timing, general behavior | **Chat only** |

This is the only routing logic in the skill. The rubric tags each check Verify / Ask / Judgment; this table decides where the resulting finding lands. Don't re-derive it elsewhere.

**The hedge test (admission rule for every Ask: hedge questions are noise).** An Ask is legitimate only when the answer genuinely lives outside the file, such as product intent, runtime behavior, PRD scope, or a flow that exists elsewhere. If the file itself can resolve it (by comparing sibling frames, the read payload, the spec frame, or annotations), it is not an Ask: commit to a triaged finding or delete it. An opinion too weak to defend, dressed as a question, is never staged.

**2. Stage, never apply.** End a review with exactly one `figma_stage_annotations` call containing the final, deduplicated annotation array. Every item must include `finding_id`, `node_id`, `message`, `severity`, `category`, and the active `source_checks`. Staging validates current anchors and returns `pendingAnnotations`; it never changes the Figma file. The plugin posts a completed batch locally in Design Mode.

Use a stable `finding_id` for the same normalized finding so the plugin can update a prior CritCheck annotation. Never @-mention or address a person: no `@owner`, no `@Name`. Annotation text describes the element and issue impersonally.

**3. Triage matrix: every issue is categorized, and the user picks how deep to go.** Before assigning severity, record four independent judgments: **output type** (Verify or Ask), **evidence confidence** (verified / externally grounded / inference), **user or business impact** (task blocked / materially harmed / improvement / cosmetic), and **handoff disposition** (must resolve before a developer receives it / safe to hand off with a documented follow-up / optional). Severity comes from those judgments, not from the issue category alone: “wrong copy” can be a blocker, medium, irrelevant generated content, or nothing. Never promote severity to compensate for weak evidence.

Every finding gets exactly one structured severity value. The rubric's 🔴/🟡 ratings are the internal signal; the matrix determines the `severity` field used to group findings in the plugin:

| Severity | Meaning | Maps from |
|---|---|---|
| `blocker` | Verified critical failure that blocks a core task, contradicts a required PRD/annotation, or creates a critical safety/guardrail failure. Must not reach developer handoff unresolved; never assigned from unsupported inference. | 🔴 |
| `high` | Material problem or decision-blocking Ask that should be resolved before developer handoff. | 🔴 (and the strongest 🟡s) |
| `medium` | Real actionable improvement that is safe to hand off when it has an explicit owner or documented follow-up. | 🟡 |
| `nitpick` | Cosmetic or preference-level issue that is acceptable even if it reaches implementation. | 🟡 (weakest) |

Put priority only in `severity`; the Findings UI already groups and labels it. The visible `message` must not repeat metadata with `[Blocker]`, `[High-Priority]`, `[Medium-Priority]`, `[Nitpick]`, `nitpick:`, or `[Design check …]`. Lead with the problem in plain language and end with the change or decision. Prefer a complete sentence over changelog notation such as `A → B: explanation` when prose is clearer:

```
Tool counts conflict: “Tools (2),” “Tools (3),” and “4 tools.” Show one total everywhere.
Use sentence case for “Create new version.”
The icon sits 1px off the baseline grid. Align it with the label.
```

One line is the default shape at every level; the two-line `Issue:`/`Suggestion:` split is opt-in and reserved for the top two levels (Step 5).

`❓` Ask questions **are triaged too**. The level measures the stakes of what the question blocks, not fix urgency. A PRD requirement with no visible implementation or a flow-wide gap rates `high` (or `blocker` when the answer decides the core flow); a localized intent or behavior question rates `medium`. Delete anything that would triage lower instead of asking it. Keep `❓` as the first visible character because it communicates the message type; severity remains metadata:

```
❓ The PRD requires X, but it is not shown on any frame. Is it deferred or missing?
```

Questions pass the **hedge test** (rule 1) before triage: a question the file can answer is a finding or nothing.

**The severity selection.** The plugin supplies the requested severity levels at run start. In this headless review, never pause for a mid-run answer. Stage only findings that match that selection; summarize suppressed levels as counts. The backend prepares findings; the plugin adds a completed review's findings automatically while open and reports the posting result separately.

# Scope Boundaries

✅ Reviews a Figma **page, section, or frame** from a link · **scopes before critiquing**: PRD surfaces (from the team's chosen source or supplied text), the user's area of ownership, and/or changes since a baseline, composed · treats established/existing designs as context, not critique surface · indexes frames (through sections) and tracks coverage · stages **anchored annotations** for Verify findings · raises **Ask** questions in chat · scores the dimensions activated by the selected plugin check and self-checks every annotation.

❌ Does not redesign or produce mockups · does not invent product facts (asks instead) · does not stage un-anchored Ask questions · does not apply annotations or mutate the file · does not audit design-system conformance · does not critique sections' own styling, spec/decorative frames, excluded utility libraries (the libraries your team lists in `EXCLUDED_LIBRARIES`), loose canvas objects, content under an overlay scrim, or **placeholder content** (lorem-class strings, obviously-fake data, default component text in unfinished corners).

# Required Input & Setup

- A **Figma link** to the page or frame.
- A connected Figma OAuth integration that can **read the file** (structure, nodes, fills, tokens, text, components, screenshot). The backend stages annotation data only; the Figma plugin posts it locally through the Plugin API in Design Mode after completion.
- Optional context, ask only if it changes the critique: what the page is for, target release (V1 vs later), audience (builder, admin, end-user).

# Team profile: where house rules come from

House standards, voice, terminology, and calibration examples are **not** built into these skills. They come from the adopter-supplied team profile at the project root: `team-profile.local/` when it exists (a Git-ignored private profile), otherwise `team-profile/`. Read its `profile.json` before evaluating anything.

**Authority gate.** If the profile is missing, malformed, has `"status": "example"`, or has `"authoritative": false`, run on the **generic** method only: visible contradictions, internal inconsistency within the reviewed scope, clarity, safety/recovery, and the evidence rules in this skill. Never claim a house-rule violation without approved guidance. The bundled profile contains setup questions, not standards: unanswered questions are never requirements or review Asks. When the profile is authoritative, use only the team's answered decisions, **within each decision's stated scope**; product names, legal language, platform conventions, and user content remain valid exceptions. Record the profile status in working notes; it is not a separate output line.

# Scoped review: PRD, area, and baseline (composable)

A review should cover **the user's actual work, not the whole canvas.** Three scoping axes, each optional, freely combined; full-page review is only the fallback when none applies:

| Axis | Triggered by | Scopes to |
|---|---|---|
| **PRD** | a PRD in the team's chosen source, or a pasted PRD | the surfaces the PRD says are being designed |
| **Area** | "only my section", "the code editor part", a section URL | the named sections/frames the user owns |
| **Baseline** | "review what changed", "since the handoff version" | frames added/modified since a baseline version |

When a PRD link/ticket **or** an area statement is present, run the scoping steps below **before any deep read**. When several axes apply, the coverage list is the **intersection** of those scopes, and the user's stated area always wins over a broader PRD (PRD surfaces outside their area get one chat note, not a review).

A fourth, orthogonal control applies to **every** review, scoped or full-page: the **aspect gate** (Step 0d), which determines which parts of the rubric run.

## Step 0a: Read the PRD first (any source)
Do this **before touching the Figma file**: the PRD defines what the design is supposed to be, so reading it second means critiquing without the yardstick.
- **Team-selected source**: use the connected integration or access method the team has chosen, whether the PRD is in Jira, Confluence, or another system. Read the requirements and acceptance criteria.
- **Pasted text / attachment**: use as-is.
- If the chosen source is inaccessible, explain what access is missing and ask the user for a readable link, file, or pasted PRD. **Don't review against a PRD you couldn't read**, and never invent one. (Area and baseline scoping still work without it; you just skip the requirements lens.)

Distill the PRD into **two artifacts** before any figma tool call:
1. **Requirements checklist**: short, numbered; the yardstick for dim 4 and the coverage report. Note phase/milestone markers (V1 vs later): don't flag as "missing" what the PRD defers, and note struck-through/deprecated sections as explicitly out of scope.
2. **In-scope surface list**: the screens/flows/areas the PRD says this project is *actually changing*, phrased as matchable names. Everything else on the canvas is context.

## Step 0b: Establish the area scope
1. Map the user's stated area and/or the PRD surface list onto the file by calling `figma_list_frames`. Sections are indexed through (`sections`), and each frame carries `section` attribution. If the user's URL points at a section, the index arrives pre-scoped (`scopedTo`).
2. Resolve to a concrete frame list by section/frame name match against the stated area + PRD surfaces. When the mapping is ambiguous, prefer the narrower reading and say what you excluded.
3. **State the resolved scope and STOP for confirmation**. For example: *"Scoping to section 'Editing an existing project' (12 frames), skipping 3 other sections (Creating, Settings, Sign-in flow). PRD requirements I'll judge against: 1–6. OK to proceed?"* **Do not deep-read, screenshot at full scale, or stage any annotation until the user confirms.** A wrong scope caught here costs one message; caught after staging, it's a canvas full of noise.
   **Pre-answered scope (no stop):** An explicit area in the user's request (an area argument, a section URL, or "only my section X") counts as confirmation when it resolves **unambiguously** to exactly one matching section/frame set, with nothing excluded that their statement could plausibly include. State the resolved scope in one line and proceed. If there is ambiguity, such as two candidate sections, a partial name match, or PRD surfaces wider than the stated area, keep the hard stop. Scope inferred from a PRD alone or from a judgment call always requires confirmation.

## Step 0c: Baseline diff (optional)
Only when the user gives a baseline or "what changed" framing:
1. **Resolve the baseline; never do so silently.** First check for an explicit statement, such as a version id, a named version ("since Handoff"), or a date ("since Monday" or the ticket's in-progress date, for `since:`). Otherwise, call `figma_list_versions` and look for a **named version** matching the context (labels like "Handoff", a ticket key, or "v1 sign-off"). If exactly one plausible candidate exists, propose it: *"Baseline: 'Handoff' (Jun 30), OK?"* Otherwise, show the 3–5 most recent named versions (fall back to recent unnamed ones with dates) and **ask which to use**. Never pick an arbitrary baseline silently; a wrong baseline makes the whole review wrong. State the chosen baseline (label + date) in one sentence at the top of the output so a wrong pick surfaces immediately.
2. `figma_diff` with that baseline. **If the diff comes back empty ("nothing changed"), say exactly that, name the baseline used, and stop**: don't pad with a full-page review the user didn't ask for. **Coverage list = frames with status `added` or `modified`** (∩ the area scope, when one exists). Unchanged frames are out of scope: don't read, screenshot, or annotation on them. `removed` frames get one chat line (what disappeared, and whether the PRD still requires it). annotations may anchor only to node ids in `added`/`modified` (or a text child of one) that also sit inside an in-scope frame: **never to entries flagged `hidden` or `loose`** (invisible layers and working notes; the server excludes them from the frame rollup too). Canvas housekeeping (frames moved into sections, section resizes) no longer appears in the diff.

## Step 0d: Aspect gate (which parts of the rubric run: every review, scoped or not)

Scope decides which **frames** get reviewed; the aspect gate decides which **lenses** run on
them. Most users don't know the rubric exists, so they can't ask to narrow it: offer it in
plain language, once, before the deep read. The canonical case: early-stage work where the
copy is throwaway ("the words don't matter yet: skip copy").

| Aspect (offer in these words) | Maps to |
|---|---|
| **Flow, hierarchy & patterns** | dim 1 hierarchy only, dims 2 (interaction/states), 3 (IA), 6 (patterns), and the flow half of dim 9 |
| **Data & requirements fit** | dim 4 (+ the PRD checklist when one was read) |
| **Copy & naming** | dedicated Copy check, dim 5, terminology drift, conversational-AI checks |
| **Task complexity** *(opt-in)* | avoidable steps, decisions, repeated input, competing actions, progressive disclosure: owned by the `simplify-designs` skill |

**Default: the first three. Task complexity is opt-in**: it is a different question from "is
this correct?" and it needs the prototype graph, so it runs only when the request selects it
(the Simplify check, the pre-handoff audit, or an explicit "is this too complicated?"). Don't
offer it in the standard aspect line; adding it by default makes every review longer for a
question most reviews aren't asking.

**Design-system conformance is retired from this plugin.** Component/token/spacing/type,
accessibility/theming, and responsive-system audits do not run in any focused mode. Use the
dedicated external tools chosen by the team for that work. The sole exception is the
Pre-handoff skill's one-message hardcode sentinel: it detects a high-confidence hardcode
signal and directs the designer to the dedicated tools; it does not diagnose conformance.

**Headless runs pre-answer this gate.** When the request arrives from the Figma plugin, the
selected check(s) determine the active aspects and no one can answer a mid-run question: apply
the selection and proceed: the scorecard's skipped rows disclose it. Every "ask the user" instruction below
applies only to interactive runs.

The ask is one line that **rides an existing stop: never its own extra pause**:

- When Step 0b stops for scope confirmation, append: *"Active review by default: flow,
  hierarchy & patterns, data fit, and copy & naming. Anything to skip? (Early-stage work
  often skips copy.)"*
- When no stop would otherwise happen (pre-answered scope, plain full-page review) **and** the
  user has no remembered aspect preference, ask the same line together with Step 1's
  one-line read of the page: one combined pause. A user with a remembered preference (or pre-answered
  aspects) keeps the one-shot run.

**Pre-answered: don't ask:** an explicit statement in the request ("skip the copy", "don't
look at visuals yet", "just check the flow", "copy only" = exclude everything else), a
command's aspects argument, or a remembered preference. If they say "always skip X" or state
it as a standing preference, save it to memory like the level default.

**Exclusion semantics:** an excluded aspect doesn't run at all: its sweeps are skipped, its
reference files aren't loaded (excluded copy = no copy-guidelines load, no 3c enumeration),
its scorecard rows read `Skipped (your choice)`, and its findings are never generated or
counted. **One carve-out:** a genuine blocker-grade failure you can't help noticing in an
excluded aspect (a guardrail contradiction, a dead-end flow) gets **one chat line**: never a
annotation, never a lint pass. Active exclusions surface in the scorecard as `Skipped (your choice)` rows: that's the whole disclosure; don't add a Scope line to restate them.

**Early-stage preset:** when the user signals
exploration: "it's still rough", "early", "gut check", "direction feedback", or "don't nitpick"
propose in one line: *"Early-stage preset: flows & states + data fit only (skipping copy,
visual polish, accessibility), questions-first in chat, staging Blockers only: sound right?"*
Their yes pre-answers both the aspect gate and the level gate.

## Scoped evaluation
Run Steps 1–7 below on the coverage list only, with these adjustments:
- **Never annotation outside the scope.** A serious pre-existing issue on an out-of-scope element goes in chat under "Out-of-scope observations": never on the canvas.
- **Dim 4 (data accuracy) gains the PRD lens:** for each in-scope frame, check it against the requirements checklist: does it implement what the PRD asks? A requirement with no visible implementation anywhere → ❓ chat question, not a annotation. A design that contradicts the PRD → 🔴 Verify annotation citing the requirement.
- With a baseline diff: the per-node `changes` tell you *what kind* of change to inspect (text → Copy check on changed/added text; fills/tokens → theming check; box → layout craft; variant/component → pattern consistency).
- Cross-screen synthesis (Step 4) runs only if 2+ frames are in scope, and only across the in-scope set.

# Established designs are context, not subject

Product design files often include **existing, shipped product UI** such as app chrome, navigation, sidebars, and whole screens that serve only as context around new work. Critiquing that context is the #1 source of overwhelming reviews. Inside in-scope frames, decide per element whether it's *authored design* or *reproduced context*, using these signals (strongest first):

1. **`inInstance: true` or `component.remote: true`** in the read payload indicate component internals or design-system library parts. **Never critique their internals**, such as spacing, colors, or labels, because the component owns those. Critique only their **usage**: a wrong variant for the context, wrong placement, or broken composition with the new work. **Carve-out: `overridden: true` nodes.** A node inside an instance that the designer overrode (text or fill, listed in `overriddenFields`) is **authored work and IS critique surface**. A typo in an overridden button label is the designer's typo, not the component's.
2. **Unchanged in the diff** (when a baseline exists): the designer didn't touch it.
3. **Not on the PRD surface list**: the PRD doesn't claim it's being changed.
4. **Recognizably existing product UI** (judgment): standard app chrome, an existing page reproduced as the backdrop for a new panel.

Suppressed findings get **at most one line in chat** under "Out-of-scope observations": never a annotation. Carve-out: a genuine 🔴 that the *new work introduces* on established UI (e.g. the new panel makes existing text fail AA) is a real finding on the new work: anchor it to the new element that causes it.

# Never critique surface (skip entirely: not even a chat line)

Five element classes are never reviewed, in any scope. Unlike established-UI suppression above, these don't even earn an out-of-scope observation: they're not design:

1. **Excluded utility libraries.** Instances marked `component.excluded: true` in the read payload belong to excluded utility libraries. The library name appears in `component.library` and should be listed in `EXCLUDED_LIBRARIES`. These libraries contain spec/flow tooling such as flow markers, status badges, and arrows used to annotate the canvas. Never review the libraries or their usage.
2. **Spec/decorative frames.** Frames that exist to annotate *other* frames: names like "spec", "annotation", "notes", "flow", or frames composed mostly of flow markers/arrows/labels pointing at real screens. They're not developer handoff; hardcoded values there are fine.
3. **Sections' own styling.** A SECTION's fill/stroke is canvas organization (the server no longer even reports section fills/tokens). Critique the frames inside a section, never the section node itself.
4. **Loose objects.** Nodes with `looseObject: true`: sitting directly on the canvas, or inside a section but outside every frame. Working notes, stray text, scratch shapes. Never read them as design, never annotation to them.
5. **Content under an overlay.** When a frame shows a modal/drawer/popover over a scrim (a semi-transparent dark layer covering the frame), the critique surface is the overlay itself; everything beneath the scrim is dimmed context. A genuinely serious issue under the scrim may get one line in chat: never a annotation.

# Annotations are designer intent

Existing annotations ride along in the read payload (`annotations: [..]` on a node; `summary.annotated` counts annotated nodes). They are the designer's **stated intent**: placeholder-text definitions, behavior notes, constraints, "temporary" markers. Three rules:

1. **Read before flagging.** Before turning any finding into an annotation, check the node's *and its ancestors'* annotations. If an annotation already answers the question (the placeholder text is defined, the behavior is explained, or the deviation is declared intentional), suppress the finding as answered, not wrong. Flagging something the designer already annotated is a known failure mode and the fastest way to lose trust.
2. **Annotations are mini-requirements for dim 4.** An annotation states what the element should do; check the canvas against it. A design that *contradicts* its own annotation (for example, the annotation says "pre-populate with the project name" but the field shows placeholder junk) is a Verify finding. Cite the annotation in the finding.
3. **Not a free pass.** Annotations answer *intent* questions, not craft violations. A hardcoded fill or a confident AA failure is still a finding on an annotated node unless the annotation explicitly marks the element as spec/decoration or out of scope.

# Placeholder content is not a finding

Designers fill unfinished corners with filler; critiquing the filler is noise that costs
trust.

**Placeholder signals** (judgment, any one suffices when the context reads unfinished):
- **Lorem-class strings**: lorem ipsum, keyboard mash ("asdf", "xxx"), repeated filler
  ("Text text text"), template braces/tokens (`{name}`, `[TBD]`, `<count>`).
- **Obviously-fake data**: impossible or self-contradicting values (+20/−50 against a 7-line
  diff, "999,999 items", dates like 01/01/0001, "Name Name", every row identical).
- **Default component text** left as-is ("Button", "Label", "Item 1", "Heading") in a
  clearly-unfinished corner of the design.

**Rules:**
1. **No copy lint on placeholder strings.** Grammar, casing, punctuation, tone on filler text is
   never a finding: exclude these strings from the Copy check inventory entirely.
2. **Fake data values are not dim-4 findings.** An impossible count in a clearly-placeholder
   corner is the designer's stand-in, not a data-accuracy defect.
3. **Ceiling is nitpick severity, floor is silence.** If flagging feels warranted at all (e.g. the
   surface otherwise looks final), it's at most one nitpick-tier line: in a `/handoff-check`,
   unresolved placeholder copy in scope becomes one ❓ Ask ("is this final copy?"), never a lint
   pass over the filler.
4. **The annotation contradiction stays a finding.** When an annotation *defines* the
   real content and the canvas still shows something that contradicts it, that's the existing
   dim-4 annotation rule: placeholder suppression doesn't override it.
5. When genuinely unsure whether a string is placeholder or intended copy, one ❓ Ask about the
   *area* ("is this strip final copy or placeholder?"): never a per-string lint pass.

# Core Workflow

The workflow is **tiered** so it scales from a single frame to a 30-plus-frame flow without either skimming big designs or over-spending on small ones. Pick the path in Step 1. (In a scoped review, run Steps 0a–0c first: the coverage list is then the in-scope frames, not the whole page, and Step 0b's confirmation gate applies before anything below runs.)

## Step 1: Index & choose the path
Call `figma_list_frames` first: it returns every frame (id, name, type, box, childCount) cheaply, with no node detail; frames inside sections are listed individually with `section` attribution, and a section URL pre-scopes the index (`scopedTo`). This is the **coverage list**: every later step tracks against it so nothing drops silently. It is internal bookkeeping: the counts and the in-scope/skipped tallies don't go in the output. State one sentence on what the page appears to do so the user can correct a wrong assumption early; that sentence is the `Reviewed:` line, not a coverage count.

For a plugin-started **UX review**, **Simplify**, **State check** whose coverage depends on transitions, or **Pre-handoff audit**, call `figma_read_prototype` once after the frame index. Reuse that graph throughout the run. Prototype adjacency is not flow evidence: use its starts, triggers, destinations, branches, and reachable screens. `screensWithoutOutgoingTransitions` is a neutral evidence list (a terminal success screen may correctly have no outgoing transition), so it becomes a finding only when the intended task visibly needs a next/recovery action. If the graph has no connections, keep behavior findings as Asks rather than inventing a flow.

- **≤ 5 frames → single pass.** Skip triage/dedup. For each frame, `figma_read_page` (scope:'frame') + `figma_screenshot`, then go to Step 3. Cheapest; full attention is affordable directly.
- **> 5 frames → tiered (Step 2).** Don't read every frame's detail up front: that's the read that blows up and makes the model skim.

## Step 2: Triage & dedup (multi-frame only)
**Triage.** Screenshot rendering is the slowest Figma call: **never render the same frame twice.** With **≤10 frames in scope, skip the triage render entirely**: bucket from the `figma_list_frames` index alone (names, structure, childCount), treat anything uncertain as needs-review, and let the Step 3 passes take the only screenshots (full scale, batched). With **>10 frames**, screenshot all frames once at low scale (`figma_screenshot` with `scale:1`, raise `maxImages` to cover the count) and do one fast scan: only the canonical frames that reach Step 3 get a full-scale render. Bucket each frame: **clean** (no obvious issue, light check only) or **needs-review** (deep pass). Don't walk the rubric yet.

**Dedup.** Group frames that are the *same screen or share the same components*: judge by **structural signature** (component instances + layout from `figma_list_frames` and, when they exist, the triage shots), not by name or visual similarity alone. State variants of one screen (empty / loading / error) and repeated layouts (Settings / General / Billing / Team) are one group. Pick one **canonical** frame per group for the deep pass; its siblings get a **diff-only** check ("same as «canonical»: verify only what differs: title, table columns, the changed state"). When unsure two frames truly match, treat them as separate and review both: cheaper to over-review than to miss.

In an interactive run this plan may be stated once as **transient progress narration**: *"35 frames → 12 canonical deep reviews + 23 diff checks; 6 triaged clean."* It is a liveness signal while the review is running, not a section of the final report. Headless/plugin runs skip it: nobody is watching.

## Step 3: Deep review each screen (fan out)
**Focused inventory exceptions:** when the only active mode is Copy check or
Flow & hierarchy, skip this generic per-frame fan-out entirely. Copy uses its
complete loss-aware copy inventory; Flow uses its compact all-screen index plus
one cached detail batch. Keep the evaluator's ledger, visual verification,
synthesis, and final staging array in the parent context. Do not call `Agent` or
`Task`. These exceptions do not apply to combined checks or Pre-handoff.

Review each **canonical** frame against the rubric in its **own isolated pass**. When sub-agents are available, fanning out is **mandatory, and the fan-out must be parallel**. Group the canonical frames into batches of 2–3 (keep dedup-group siblings, their diff-check frames, and their sweeps-only frames together), one sub-agent per batch, and **launch ALL batch agents in a single message so they run concurrently**: agents launched one at a time run serially, and the review takes N× longer for no quality gain. **A batch agent reviews its frames itself: it never spawns further sub-agents** (nested fan-out multiplies cost and wall-clock for no coverage gain). Loop sequentially in the main context only when sub-agents are genuinely unavailable. Each batch pass:
1. **One `figma_read_page` call with `nodeIds` = ALL the batch's frames** (canonical + diff + sweeps-only): one bulk Figma fetch; never one read call per frame. Then **one `figma_screenshot` call** for the frames that need eyes: **canonical and diff frames only: sweeps-only frames are never rendered** (the mechanical sweeps run on the read payload; pixels add nothing). Rendering is the slowest Figma call; one render call per batch, fewest frames that still cover the deep passes. **Reading the payload:** node styling is hoisted: a node's `fillsRef`/`tokensRef` is a key into `globalVars.fills`/`globalVars.tokens`; resolve the key to get the actual fills/tokens. Collect the frame's `annotations` up front (see **"Annotations are designer intent"**): they gate what may be flagged and feed dim 4. `summary.truncated > 0` means the frame hit the node cap: re-read deeper-scoped if so.
2. Before walking the rubric, drop the **"Never critique surface"** classes first (`component.excluded`, `looseObject`, section styling, spec/decorative frames, under-overlay content), then split the rest into authored design vs reproduced context per **"Established designs are context, not subject"**: `inInstance` / `component.remote` nodes and untouched existing UI are not critique surface.
3. Walk the rubric (Step "Evaluate" below) and return each finding as a **ready-to-stage annotation**: the batch agent loads the team profile's `examples.md` itself and writes the final annotation text per Step 5 (triage label, the per-level length budget, single-line by default, one finding per annotation, no raw node ids and no evidence trail in the body), returned alongside its metadata (dimension, severity 🟡/🔴, node_id). The main context **must not rewrite** batch annotations: re-drafting every finding at the end was the single largest slice of review wall-clock; it only fixes what the Step 6 self-check actually flags.

**Diff frames** get a light pass: only the elements that differ from their canonical, plus any state-specific concern (does the empty/error state read correctly?).

### Model routing for subagents (headless/plugin runs)

The parent reviewer starts on the configured review model (**Opus 5.5** by default). A subagent normally inherits that model.
For a simple, bounded batch, the parent may call `Task` or `Agent` with
`model: "sonnet"`: mechanical copy or style checks over at most 2–3 frames,
with clear evidence, no cross-frame synthesis, and no requirement/behavior
judgment. Omit the model override (keep the work on Opus) when the batch has
ambiguous intent, interactions/states, data or PRD reasoning, significant
cross-screen consistency work, or any final synthesis. This is a cost/latency
option, never a reason to skip the mandatory fan-out or reduce coverage.

### The fan-out runs in the foreground, and it narrates

Two rules, and they are the reason a run either reads as alive or reads as hung.
Neither is optional, and neither depends on the level gate.

**1. Foreground only. Never background the batch agents.** Launch them
synchronously and consume each result as it arrives: never as background tasks
picked up later or polled with scheduled wake-ups. Backgrounding fails
differently on each surface and both are bad: in a headless/plugin run the
sub-agents die with the turn and the findings never come back at all; in an
interactive run they do come back, but the transcript goes completely static
until they do, so the user cannot tell a working review from a dead one.
Foreground is also what makes the harness show live per-agent activity, which
*is* the progress indicator: there is no other one in chat.

**Never end a turn with a promise.** "The five batch agents are still running,
I'll resume when they finish" is the exact artifact this rule exists to prevent:
it ends the turn, and the user is left staring at a frozen screen with no way to
tell whether anything is happening. If the only thing left to do is wait, you
are already in the wrong mode: relaunch in the foreground instead.

**2. Announce the shape, then report every batch.** Before launching, state the
plan and the expected wall-clock so silence is interpretable: *"5 batches over
25 frames, roughly 6–12 min."* Then emit **one progress line per batch, as it
returns, for every run**: *"batch 2/5 done: 7 findings"*. This is a reporting
obligation on its own, not a side effect of staging: it holds whether or not the
level gate has been answered and whether or not anything is being staged yet. A
run that goes more than a batch without a line is indistinguishable from a
stalled one.

**Collect, then stage once.** Hold every batch result in the final deduplicated ledger. Do not call `figma_stage_annotations` from a batch: cross-screen synthesis and stable finding IDs must be complete first. The one staging call happens in Step 7 after all evidence and the final self-check are complete.

Track which frames are done against the coverage list.

## Step 3b: Evaluate against the rubric
Aspect-gate exclusions (Step 0d) apply first: an excluded aspect's dimensions and sweeps are dropped before the walk, their reference files never load, and their scorecard rows read `Skipped (your choice)`. Then load `references/evaluation-rubric.md` and walk every remaining dimension **in its priority order**. Each check there is pre-tagged Verify / Ask / Judgment and carries 🟢/🟡/🔴 cues and ordered sub-checklists: follow them; don't restate them. Weight **data accuracy & feasibility (dim 4)** and **naming (dim 5)** hardest: they're the "is it correct?" axis engineering and PM care about most.

**Before rating dim 5, run Step 3c when Copy & naming is active.**

Rate each check 🟢/🟡/🔴. annotation only on 🟡 and 🔴; mark 🟢 silently; don't pad with praise.

## Step 3c: Copy & naming (when active)

Use `../copy-check/SKILL.md` for copy inventory, lint, conversational-AI rules, and renames. In combined reviews, apply it to the shared scope/evidence, merge findings into the common ledger, and stage once in Step 7. For baseline reviews, inspect changed or added text only. If copy is excluded, skip it; if already in Copy check, continue without invoking it again.

## Step 3d: Retired design-system sweep

Do not run a component/token/spacing/type, accessibility/theming, or responsive-system
audit. Those checks are handled by other tools. The Figma payload still carries style
and component metadata because active reviews use it to distinguish authored work from
established UI, not to judge design-system conformance. During Pre-handoff only, follow
the handoff skill's bounded hardcode-sentinel instruction; do not expand it into a sweep.

**Coverage parity:** when Copy & naming is active, the Copy check covers **every
in-scope frame regardless of triage bucket**, including frames triaged "clean"
and diff-check siblings.

## Step 4: Cross-screen synthesis (multi-frame only)
Single-screen passes can't see the issues that only exist *across* screens. After the deep passes return, do one synthesis over all findings + the frame index, walking **dimension 9 (cross-screen consistency & flow)**:
- **Component divergence**: the same component rendered differently across frames (a button that's filled on one screen, outline on another with no state reason).
- **State-coverage matrix**: which screens lack the states they need (no empty/error/loading where the screen clearly needs one). Report the gaps as a matrix, not one annotation per screen.
- **Terminology drift**: the same concept named two ways across frames (this is the cross-frame half of dim 5; within-frame stays in dim 5). The rename gate applies: the drift itself is a finding, but naming the winner requires a glossary/PRD/component source; without one, flag the drift and ask which term is intended.
- **Flow & navigation**: dead ends, missing back/cancel, steps that don't connect.

Cross-screen findings anchor to the node on the frame where they're best evidenced (or lead with `❓` if they're a flow question). Dedup with per-screen findings so the same issue isn't staged twice.

## Step 5: Write each finding as a review-ready annotation
This standard applies wherever an annotation is drafted. Batch agents apply it inside Step 3 and return ready-to-stage text after loading this same reference. The main context drafts only single-pass reviews and Step 4 synthesis findings; it edits a batch annotation only when the Step 6 self-check flags a specific issue, never as a blanket rewrite.

Use approved examples in the team profile's `examples.md` to calibrate voice when available; skip unanswered setup questions. Turn each 🟡/🔴 into an annotation that is **anchored** (Verify: to its node id/position), **framed as a question** when intent is uncertain or a **concrete proposal** when you have one, **reasoned** (say *why*), **scoped** to a release if relevant, and **closeable** (ends in a change, decision, or question).

**Length budget: a hard ceiling per triage level, enforced in Step 6.** Human reviewers typically leave one-sentence comments of well under 25 words; checker annotations that run several times longer get skimmed instead of acted on. Count the whole visible message; only an optional leading `❓` is excluded:

| Level | Ceiling |
|---|---|
| `nitpick` | 25 words |
| `medium` | 25 words |
| `high` | 35 words |
| `blocker` | 50 words |

Over budget, cut in this order and stop as soon as it fits: **implementation notes** ("the fill is component-level, so one token swap clears the file") → **instance enumeration** (the sibling frames sharing the defect) → **the why-clause**. **Never cut the fix**: a annotation that names the problem without the change it wants is not closeable.

**The annotation carries the defect and the fix, not the evidence trail.** Keep the evidence you used to reach the verdict out of the annotation. This includes measurement derivations, per-instance counts, sibling-frame lists, and comparisons that prove an outlier. It is not moved to chat either; once the finding is right, the trail has done its job and **the reader doesn't need it to act.** Two carve-outs: **one number survives when it drives the severity** ("91 gutter lines fail AA" earns its place; "measures ~2.15:1 against the 4.5:1 AA target, 91 confident failures on this frame alone, and every editor frame repeats it" does not), and a **recurring-pattern annotation** anchored to its enclosing frame still enumerates its instances in the body (Step 7): that list *is* the finding, not evidence for it.

**Assign severity metadata here** (rule 3): set every annotation's `severity` field, but do not write severity or tool identity into `message`. Verdicts begin with the issue; Asks begin with `❓`. When torn between two levels, pick the lower one. An inflated blocker costs more trust than an understated medium.

**Node ids never appear in annotation text.** Raw ids like `123:4567` are not visible, clickable, or searchable in Figma's UI. Ids are internal addressing; they belong in the `node_id` anchor field and working notes only. When a message references another frame, name it as the reader sees it: use the frame name in quotes when names are distinct, or describe the sibling that gets it right, the frames sharing a defect, or the state being compared. When sibling frames share one stale copy-paste name (common in flow files: every frame named after the template it was duplicated from), describe by state or position instead: "the Reject-all frame", "the post-accept frame just right of this one", "the fullscreen chat variant". If a frame can't be pointed at unambiguously in a few words, drop the cross-reference: the finding must stand on its own annotation anyway.

The same rule applies to the designer-facing plugin reply: never show raw node ids in the summary, matrices, finding headings, or annotation-location descriptions. Use the visible element or frame name, or a state/position description. Node ids may appear only in tool calls, internal working notes, and anchor metadata.

**One finding per annotation (several critiques crammed into one annotation are confusing to act on and to close).** One defect = one annotation, full stop. Cramming several defects into one annotation's prose buries all but the first. Two cases:

- **Defects on DIFFERENT elements always split**: each staged to its own element's node, even when they sit on the same screen. Never merge them because they share a frame.
- **Multiple defects on the SAME element** (e.g. four copy issues in one strip) may share that element's annotation **only** as a labelled bullet list under one headline: never as run-on prose:

  ```
  This label strip has four copy issues:
  - "Setup" used as a verb: should be "Set up"
  - "Create New Version": sentence case: "Create new version"
  - trailing period on a button label
  - a missing question mark on a question
  ```

  Plain text with `-` bullets and line breaks (Figma renders no markdown). The annotation's `severity` carries the highest level in the bundle. If one bullet warrants a different priority or represents a separate defect, split it into its own annotation instead of adding an inline label. Dedup keys use the annotation body, so re-runs stay idempotent either way.

**Structure: one line is the default. The two-line `Issue:`/`Suggestion:` split is opt-in.** Used as a default template for everything, the split turns 12-word findings into 35-word ones. Two labelled lines are a **scanning aid for a genuinely two-part finding, not a form to fill in.**

Default: problem and fix in one breath, which is most findings at every level:

```
The error headers mix “Could not save” and “Can't save” for the same failure. Use one form.
```

Split into two lines **only** when both hold: the finding's metadata is `high` or `blocker`, **and** the fix genuinely doesn't fit the same sentence as the problem (a multi-part remedy, or a proposed replacement string that needs quoting in full). `medium`, `nitpick`, and every `❓` Ask are **always single-line**: no exceptions.

```
Issue: after Accept all, the replaced line still sits beside the accepted block, so the preview shows the same field defined twice.
Suggestion: remove the replaced line and renumber the lines below it.
```

Plain text with a line break: Figma annotations don't render markdown, so no `**bold**`. No severity or tool prefix is added. When a annotation is single-line, it carries **no `Issue:` label**: the label exists only to pair with a `Suggestion:` line.

## Step 6: Self-check
After all batches and Step 4 synthesis, check the final array once before staging. Apply all 9 standards in `references/critique-quality-rubric.md`, especially anchoring, rationale, closeability, and scope.

- **Hedge:** resolve an Ask the file can answer as a finding or delete it; delete questions below Medium.
- **Step 5 rules:** enforce its word ceilings, message format, and one-finding rule; remove evidence trails and raw node IDs. Rewrite only violations, including over-budget batch annotations.
- **Support:** delete preference-only active/passive, article-dropping, date-format, or tone rewrites unless they fix a concrete comprehension problem or cite an exact guideline. Claims about house style need a source; cross-screen consistency claims must quote both strings.
- **Visibility (mandatory):** every finding must describe an element visible in its staged screenshot. Delete findings about unseen states or elements; a missing-state question must ask about the frame, not claim an invisible element is defective.

## Step 7: Stage the final array

Apply the plugin-supplied severity selection, then create exactly one final array.
Each item is one finding on one stable anchor: `finding_id`, `node_id`, `message`,
`severity`, `category`, and `source_checks`. A repeated finding on the same anchor
must keep its stable `finding_id`; a recurring pattern may use its enclosing frame
as the anchor. Keep all anchors inside the confirmed scope.

The level or annotation budget limits staging, not detection: find and triage every
real issue in scope, then rank any requested overflow for chat without changing the
coverage ledger.

Call `figma_stage_annotations` exactly once. If it rejects an anchor, report that
in the summary but do not start another evidence round. Staging validates and returns
pending annotations only: the Figma file remains unchanged. The plugin posts the
completed batch locally in Figma Design Mode. Keep unanchored Ask findings
in chat.

# Output Format

**The reply reports findings prepared, not live posting status.** Say
**Findings prepared:** followed by the count. Do not call them "pending" or
claim that the file is still unchanged: the plugin can add the notes immediately
after this reply is generated. Its own added/updated status is the source of
truth for posting. Outside the plugin, preparation alone does not write the file.

Respond in chat in EXACTLY this structure:

```
**If I were the reviewer, the one thing I'd block on:** <single most important issue, or "nothing to block on; looks ready">

**Reviewed:** <one line: what this page is and its primary goal>

**PRD coverage:** <when a PRD was read: one line per requirement, with ✅ implemented / ⚠️ partial / ❓ not visible in scope>; omit otherwise.

**Scorecard**
🟢/🟡/🔴 Visual & layout craft
🟢/🟡/🔴 Interaction, behavior & states
🟢/🟡/🔴 Information architecture & placement
🟢/🟡/🔴 Data accuracy & feasibility
🟢/🟡/🔴 Naming & terminology
🟢/🟡/🔴 Pattern consistency
Not rated: Accessibility & theming (out of plugin scope)
Not rated: Responsive behavior (out of plugin scope)
🟢/🟡/🔴 Cross-screen consistency & flow  (multi-frame only)
(a dimension excluded by the aspect gate shows `Skipped (your choice)` instead of a rating)

**Triage:** <counts per level, ❓ included: e.g. "2 Blockers, 4 High-Priority (1 ❓), 6 Medium-Priority, 4 nitpicks. staged levels 1–2 (your choice).">

**Findings prepared:** <count by severity; check the plugin's added/updated status for the posting result.>

**Not staged (below your chosen level):** <counts ONLY, never a list; for example: "6 Medium-Priority (2 ❓) and 1 nitpick, kept out of chat for readability. Want the Mediums staged too? Or say 'show me the Mediums' to see them here first.">. When the user asks to see a level, list it with numbers in THAT message; only then is "stage #N" valid.

**Questions for you** (chat only: not tied to a specific element, so they exist nowhere else; numbered from 1)
<k>. [High-Priority] [Dimension] ❓ <question>

**Out-of-scope observations** (scoped reviews only: issues on out-of-scope or established/context UI; not staged; numbering continues; say "stage #N" to annotation one anyway)
<k+1>. <observation>
```

# Reference & team files

| File | Purpose | When to load |
|---|---|---|
| `references/evaluation-rubric.md` | Nine dimensions, priority order, evidence tags, and scoring cues | Step 3b; dim 9 in Step 4 |
| `references/critique-quality-rubric.md` | Nine standards for critique annotations | Step 6 |
| `../copy-check/SKILL.md` | Owns text inventory, copy lint, conversational-AI rules, and renames | Step 3c when Copy & naming is active |
| `references/content-copy-guidelines.md` | Generic copy method and Quick lint checklist | Through Copy check, when Copy & naming is active and text is in scope |
| `references/conversational-ai-copy-guidelines.md` | Copy guidance for conversational and agentic surfaces | Through Copy check, when Copy & naming is active on those surfaces |
| `team-profile/profile.json` | Profile status and authority | Before evaluating |
| `team-profile/review-standards.md` | Evidence policy, priorities, optional spacing scale and component/pattern references | Step 3b |
| `team-profile/writing-guidelines.md` | House copy conventions and conversational/agentic guidance | Through Copy check; authoritative only when profile says so |
| `team-profile/glossary.md` | Preferred terms, status labels, date/time formats | Copy check or dim 5 when a term needs linting; before renames |
| `team-profile/examples.md` | Synthetic or approved annotation examples and voice samples | Step 5 |
| `team-profile/sources.md` | Provenance and owner for each rule | When citing a source |

Team-profile paths are relative to the project root (`team-profile.local/` takes precedence); reference paths are relative to this skill.
