---
name: handoff-check
description: The pre-handoff audit — runs all four focused checks (flow & hierarchy, simplify, copy, state) over one shared evidence set and ends in an explicit READY / NOT READY verdict, with a PRD-coverage line when requirements were supplied. The strictest pass, and the only one that returns a verdict. Use for the Figma plugin's Pre-handoff audit mode, `mode=pre_handoff_audit`, or "is this ready for handoff/eng", "pre-handoff check", "can I hand this off", "final check before handoff".
---

# Pre-handoff audit

Answers one question: **is this design ready to hand to engineering?** It runs
every focused check over one shared evidence read, then returns a verdict.

## Kernel and checks

Read `../critiquing-designs/SKILL.md` completely first — it is the shared
execution kernel and it is authoritative for scope resolution, PRD and baseline
handling, authored-vs-context filtering, the never-critique surfaces,
annotations, placeholder suppression, Verify/Ask routing, the annotation staging contract,
the triage matrix and level gate, anchoring, one-finding-per-annotation, deduplication,
and the Step 6 self-check.

Then read all four check skills completely before judging the file:

| Check | Skill |
|---|---|
| Flow & hierarchy | `../flow-hierarchy-check/SKILL.md` |
| Simplify | `../simplify-designs/SKILL.md` |
| Copy | `../copy-check/SKILL.md` |
| State | `../state-check/SKILL.md` |

Each one's finding contract, boundary, and severity tie-breakers stay intact.
This skill adds the shared evidence read, the cross-check dedup, and the
verdict — it does not rewrite them.

## Active aspects

Run the four active checks, including the opt-in Task complexity lens owned by
Simplify. Design-system auditing, its full style sweep, accessibility/theming
audit, and responsive-system audit are retired from this plugin. Pre-handoff
adds only the bounded hardcode sentinel below; dedicated tools own the full
diagnosis.

## Run

1. Resolve scope with `figma_list_frames`.
2. **PRD.** A handoff check judges the design against what it was *supposed to
   be*. If a PRD was supplied, run the kernel's Step 0a and build the
   requirements checklist. If none was supplied, proceed — but never invent
   requirements, and say in the output that the requirements lens was skipped.
   This runs headless: don't stop to ask for one.
3. Call `figma_read_prototype` **exactly once** and reuse that graph across
   every check that needs it.
4. **One shared evidence set.** Read and screenshot each in-scope frame once,
   through the kernel's tiered read, and run all four checks against that same
   payload. Never re-read a frame per check.
5. **No triage-clean skipping.** Every in-scope frame gets the full treatment —
   deep pass plus Copy check. The tiered and canonical-dedup machinery still
   applies for *reading efficiency*, but no frame may be bucketed
   "clean — light check only". Verify full coverage against your own list rather
   than reporting it.
6. **Hardcode sentinel — one message maximum.** Inspect the shared payload for
   at least one high-confidence hardcoded design value on visible, authored
   product UI. Current reliable signals include `hardcodedColor: true` and a
   visible stroke whose `globalVars.strokes` entry is both `bound: false` and
   `styled: false`. Also treat an emitted positive `cornerRadius`, auto-layout
   gap/padding, or `fontRef` as a signal only when its matching property is
   absent from the node's resolved `tokensRef` and, for typography, no
   `textStyle` is present. A single signal is enough; do not enumerate
   hardcodes, call an unusual value a violation, or infer a complete
   design-system audit.

   Exclude hidden nodes, `looseObject` working material, SECTION styling,
   spec/decorative/annotation frames or labels, excluded utility components,
   remote/pristine component instances and internals unless the relevant
   property is explicitly overridden, and anything not visible in the
   rendered design. If the evidence survives those exclusions, stage exactly one
   high-severity annotation on the first visible authored element:

   `At least one likely hardcoded design value was detected here. Before handoff, please double-check the scoped design with Lint Roller or Figma's Design Check plugin.`

   This is a handoff gate until the dedicated check is completed, but it is not
   a claim that every raw value is invalid. If no qualifying signal exists,
   emit no hardcode message. The sentinel participates in normal deduplication.
7. **Deduplicate across checks.** A single issue found by two checks is one
   finding and one annotation, attributed to every check that found it. One annotation per
   unique anchored issue.
8. Apply the kernel's self-check and staging rules.

## Reporting

- **Every unpinned level is enumerated in full.** This overrides the kernel's
  counts-only rule for suppressed levels: at handoff the complete list of what
  *isn't* on the canvas is the deliverable, not noise. staged levels still report
  as counts only — the kernel's rule that a staged annotation is never restated in
  the reply holds here too, and at level 2 the staged half is the larger half.
- **The level gate still governs the canvas.** Default to level 2 — Blockers and
  High-Priority staged, so the canvas becomes exactly the fix-before-handoff
  list; Medium and nitpicks are the enumerated chat report.
- **A PRD-coverage line is mandatory** whenever a PRD was read: ✅ implemented /
  ⚠️ partial / ❓ not visible in scope, one line per requirement.
- **Narrate progress.** This is the longest run of any check — four checks over
  every in-scope frame with no clean-skipping — so the kernel's foreground and
  per-batch reporting rules matter most here. State the batch count and expected
  wall-clock before launching, then one line per batch as it lands. Never
  background the batch agents, and never end a turn saying they're still running.

## Verdict

The verdict replaces the kernel's opening line and is the first thing in the
output:

- **`✅ READY`** — zero Blockers, zero High-Priority findings, and no PRD
  requirement rated ❓ or contradicted. Medium findings and nitpicks may exist;
  list them as follow-ups.
- **`🛑 NOT READY — <n> Blocker(s), <m> High-Priority`** — followed by the
  blocking list, one line each with its annotation location. **A PRD contradiction is
  always NOT READY.**
- If the requirements lens was skipped, append *"(craft only — no PRD was
  provided)"* to either verdict.

## Output

The verdict on the FIRST line, then a short combined summary, then one clearly
labeled section per check in this order — Flow & hierarchy, Simplify, Copy,
State — each using its own skill's output contract. Then the
PRD-coverage block and the full four-level triage report.

## Never

- Never say READY while any Blocker or High-Priority finding stands, or while a
  PRD requirement is contradicted.
- Never soften the verdict into prose — it's the first thing the user scans for.
  Keep the ✅/🛑 line exact.
- Never fabricate a PRD or requirements the user didn't provide.
- Never stage two annotations for one deduplicated issue.
- Finish with one `figma_stage_annotations` call only after the final deduplicated
  array is complete. Staging does not change the Figma file; the plugin posts
  the completed batch locally in Figma Design Mode.
- Never turn the hardcode sentinel into a full design-system report or annotation it
  to annotations, working notes, hidden content, or non-design material.
