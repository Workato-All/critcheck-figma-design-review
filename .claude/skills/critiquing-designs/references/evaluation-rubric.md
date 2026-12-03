# Evaluation Rubric

Nine dimensions in review-priority order. Evaluate in this order. For each, the reviewer's question is the lens; the 🟢/🟡/🔴 cues tell you how to rate.

This rubric is applied by an automated checker that receives **only a Figma link** — no ticket system, no backend, and no running prototype unless the caller supplies them.

> **Verify / Ask / Judgment tags below** decide *whether* a check produces a finding. *Where* that finding lands (anchored verdict, anchored `❓` question, or chat-only) is governed by the routing table in SKILL.md. The split is per-check, not per-dimension; most dimensions contain both.

> **House standards come from the team profile.** Wherever a check below refers to a spacing scale, component library, glossary, or platform pattern, use the team profile (`review-standards.md`, `glossary.md`) **only when `profile.json` marks it authoritative**. Without an authoritative profile, rate only what the file proves on its own: internal inconsistency within the reviewed scope, visible contradictions, and clear user impact. Unanswered setup questions are not standards or grounds for findings.

---

## 1. Visual & layout craft

**Reviewer's question:** Is the spacing, alignment, hierarchy, and iconography intentional and consistent — and have alternatives been compared?

**Ordered sub-checklist (check in this order):**

1. **Spacing** *(Verify)* — when the authoritative profile's `review-standards.md` defines a spacing scale or common spacing references (form-field gaps, table-cell padding, page insets, and so on), flag gaps and padding that are off that scale. Without one, flag only **internal inconsistency**: the same relationship spaced two different ways within the reviewed scope (two stacked forms with different field gaps, sibling cards with different padding) with no grouping reason. Never invent a numeric standard.
2. **Hierarchy** *(Judgment)* — do size, weight, and color rank elements by actual importance, or are elements competing for attention?
3. **Alignment** *(Verify)* — shared edges and baselines within a group; flag 1–3px misalignments.
4. **Iconography** *(Verify + Judgment)* — icons used all-or-nothing for a class of elements; each icon legible without relying on its label.
5. **Intentionality** *(Judgment)* — evidence choices were made, not defaulted (untouched component defaults; one spacing value used everywhere regardless of grouping).
6. **File hygiene** *(Verify)* — no stray/loose frames outside the main artboard, leftover explorations, or competing duplicate versions left on the page.

- 🟢 Consistent spacing/type, intentional color, icons that read clearly, clean file.
- 🟡 Minor: inconsistent weight/opacity, icon ambiguity, borders/shadows that fight the hierarchy, a stray frame left on the page.
- 🔴 Cluttered or arbitrary layout; color/contrast that misleads; an element that doesn't read as what it is.
- Example question (synthetic): "Some toolbar buttons have icons and some don't — use icons for all of them or none?"

## 2. Interaction, behavior & states

**Reviewer's question:** Is every state and action specified — at the element level (click, hover, toggle, required/optional, default, disabled, loading) *and* the screen level (empty, error, permission-denied, unsupported)?

*Mostly Ask.* A state is only checkable if the designer drew it; otherwise it's invisible from a link and must be raised as a question, not asserted.

**Two layers to check:**

- **Element states** — interactive behavior of a control: click outcome, hover, disabled, loading, toggle, required vs optional, default.
- **Screen states** — whole-screen conditions: empty, error, permission-denied, unsupported.

- 🟢 Interactive elements and the screen's off-states are defined and worded.
- 🟡 A behavior or state is implied but unstated (hover, loading, disabled, placeholder error copy) → ask.
- 🔴 A core action's outcome is undefined, or a screen that clearly needs empty/error handling has none.
- Example questions (synthetic): "What happens after the user clicks Retry?"; "Is this field required or optional?"; "What does a member without edit permission see here?"

**Applicability triggers — which states a surface actually owes.** Don't assume every state applies everywhere; derive applicability from the visible controls, prototype connections, annotations, and requirements. When one of these is present in scope, the listed states become checkable:

| Trigger visible in scope | States it makes applicable |
|---|---|
| Collection / list / table | load failure, empty data, zero search results, partial or paginated loading where relevant |
| Form | required/format/duplicate validation and its client/server timing, submit disabled, submit failure, success, unsaved-change handling when leaving loses work |
| Permissioned surface | permission denied, unavailable-action handling |
| Destructive action | consequence confirmation, in-progress, failure/recovery, undo or an explanation of permanence |
| Async job or action | queued/loading, long-running or timeout, abandonment (user leaves mid-process), partial failure, success, cancel/retry where supported |
| Agentic action | thinking / tool-running, permission or guardrail refusal, partial response, timeout, cancel/retry, preview/confirmation, execution failure, success, undo for reversible actions |

**Three suppressions on loading, in order of how often they fire:**

- **Platform-owned loading is silent.** Initial page load, button loading, and pagination loading belong to the platform's existing loaders, not to the feature design (the team profile's `review-standards.md` may list them). The usual move is deference — ask whether the surface can reuse the existing whole-page loader. Raise one only where the surface visibly departs from the established pattern.
- **Latency you can't source is not a finding.** Whether an async path owes a loading state depends on how long it actually takes, and that answer lives with engineering. Ask for the number; never rate the absence.
- **A loading state promises content.** Where a lazily-fetched element may resolve to nothing, a skeleton or spinner is a defect rather than a gap — it advertises content that never arrives, then collapses. Rendering nothing until the data lands is the better answer, so don't ask for a loader there.

**An empty dataset and zero search results are distinct states** — "nothing here yet" and "nothing matched your filter" need different copy and different next actions. Never collapse them into one generic empty state.

**Never call a state Missing without recording the evidence that makes it applicable.** If the visible UI makes the condition plausible but runtime support is unknown, that's a grounded ❓ Ask, not a verdict. If applicability itself is speculative, stay silent.

## 3. Information architecture & placement

**Reviewer's question:** Is each element in the right place, grouped with what it belongs with, and ordered by priority?

*Judgment, from the file.*

- 🟢 Logical grouping; order reflects importance; element lives where users expect.
- 🟡 Plausible but debatable placement or ordering.
- 🔴 Element in the wrong section; alphabetical where priority-based is needed; redundant grouping.
- Example question (synthetic): "Should this list be ordered by most recently used rather than alphabetically?"

## 4. Data accuracy & feasibility

Whether the UI *claims or implies* something the real system can or can't do — fields that exist, values the backend generates vs. ones the user types, constraints, and validation.

**Delivery: Ask.** From a link the checker can't see the backend, so it never *asserts* here — it raises questions, only when something **visible in the design triggers** them (so each prompt is specific, not boilerplate). When a question is tied to a **specific field or element**, stage it as a labelled `❓` annotation rather than burying it in chat.

**Reviewer's question:** Does the UI imply anything the real system can't actually deliver?

- 🟡 Raise as a question when a trigger is present.
- 🔴 Only when the design is internally contradictory (e.g., a clearly generated value shown as an editable field).

**Triggered questions (ask only when the cue appears in the design):**

1. **Generated values** — a field that looks like an ID, token, hash, or timestamp is shown as editable → "Is this backend-generated? If so it shouldn't look editable."
2. **Required vs optional** — a form marks a field required or optional → "Does the system actually enforce this?"
3. **Field existence** — an unusual or unfamiliar field appears → "Does this field exist in the real model, or is it illustrative?"
4. **Schema structure** — the UI implies arrays, nesting, or repetition → "Does the model support this structure?"
5. **Validation** — names or inputs with no visible rules → "Are there duplicate / format / limit rules?"
6. **Redundancy** — two fields look like the same thing → "Does this duplicate a value the model already provides?"

## 5. Naming & terminology — *engineering and PM's top concern*

**Reviewer's question:** Is every label correct, unambiguous, and identical to how the same concept is named elsewhere in the product?

- 🟢 Labels are clear, correct, and consistent with the rest of the product.
- 🟡 A label is ambiguous or could be more obvious.
- 🔴 Wrong, confusing, or inconsistent term (for example, a "Today" label on an expiry that is really a rolling 24-hour window).

**Ordered sub-checklist (check in this order):**

1. **Mechanics** *(Verify)* — typos, capitalization, hyphenation, grammar, plural/singular. Objective and usually quick to resolve — just flag the fix.
2. **Canonical terms** *(Verify if an authoritative glossary is present, else Ask)* — does every status/state word and key noun match the product glossary? Status labels (rejected, pending, approved, published, active, read-only, draft, archived) are the most re-litigated vocabulary. Lint against the team profile's `glossary.md` only when the profile is authoritative.
3. **Consistency ("…everywhere")** *(Verify within the page / Ask across surfaces)* — is the same concept named the same way throughout? If the same thing is labeled two different ways **on this page**, that's visible in the file — stage it as a **Verify** annotation. Only when consistency depends on **other pages/files you can't see** raise it as an **Ask** question (name the other surface if known).
4. **Ambiguity** *(Judgment)* — is the label unambiguous to the *target user*? The largest naming bucket and a judgment call — propose an alternative, don't dictate.
5. **Microcopy** *(Verify presence / Judgment on quality)* — are tooltips, placeholders, helper text, and button labels present and accurate where needed?

## 6. Pattern consistency

**Reviewer's question:** Does this reuse an existing component or pattern from the product's design system, and if it diverges, is there a stated reason?

*Verify presence / Judgment on divergence.* "Existing" means visible in the file (another frame, a library instance) or listed in the team profile's component/pattern references. Never assert that a pattern exists elsewhere in the product without one of those sources — ask instead.

- 🟢 Reuses established components/patterns; divergence is justified.
- 🟡 Reinvents something that already exists, without explanation.
- 🔴 Conflicts with an established pattern users rely on.
- Example question (synthetic): "The other settings pages use the shared stepper — can this setup flow reuse it?"

## 7. Accessibility & theming — retired from this plugin

Do not evaluate or emit findings for this dimension. Design-system and
accessibility conformance belong to dedicated external tools.

## 8. Responsive behavior — retired from this plugin

Do not evaluate or emit findings for this dimension. Responsive-system
conformance belongs to the same dedicated external toolchain.

---

## 9. Cross-screen consistency & flow — *multi-frame reviews only*

**Reviewer's question:** Across all the screens in this flow, is the same thing built the same way, are the needed states present everywhere, and does the flow connect?

Applied in the synthesis pass (SKILL.md Step 4), over all per-screen findings + the frame index — not on any single screen. Four checks:

1. **Component divergence** *(Verify)* — is a shared component rendered consistently across frames? Flag a control that's one variant on screen A and a different variant on screen B with no state reason (filled vs outline button, two row heights for the same table, an input styled two ways). Anchor on the diverging instance; name the screen it should match.
2. **State-coverage matrix** *(Verify drawn / Ask missing)* — do screens that need empty / loading / error / permission-denied states actually have them? Build the matrix (screen × state); flag the holes. Report as one grouped finding, not one annotation per screen.
3. **Terminology drift across frames** *(Verify)* — is the same concept labeled the same way on every screen? The same object called "Connection" on one screen and "Account" on another is a cross-frame dim-5 issue; within a single frame it stays in dim 5.
4. **Flow & navigation** *(Ask, usually)* — do the screens connect? Dead ends, a step with no back/cancel, a primary action that leads nowhere, a missing confirmation step. Mostly Ask (the file rarely encodes navigation) — lead with `❓`.

- 🟢 Shared components match across frames, needed states are present everywhere, terms are consistent, the flow connects end to end.
- 🟡 A component diverges without reason, one screen is missing a non-critical state, a term drifts on a secondary screen.
- 🔴 A core component is inconsistent across the primary flow, a screen that clearly needs an error/empty state has none, or the flow has a dead end with no path forward.

---

## Rating discipline

*(Routing — where findings land — lives in SKILL.md. This is rating discipline only.)*

- Stage annotations only for 🟡 and 🔴. Mark 🟢 silently.
- **No cap** — if something is objectively wrong, flag it. Bundle only a *same-issue batch* the reader fixes at once ("14 spacing values off the team's spacing scale"); stage element-specific findings on their own node even when that means more annotations. Anchor accuracy beats a low count.
- Stay selective only on **judgment** calls (hierarchy, intentionality, ambiguity): raise them only when high-signal — a confidence bar, not a number.
- Weight dims **4 (data accuracy)** and **5 (naming)** hardest — the "is it correct?" axis engineering/PM care about most.
