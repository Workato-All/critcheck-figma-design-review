---
name: copy-check
description: Copy-only sweep of a Figma design — every authored visible string linted against the generic copy method plus the team profile's writing guidelines and glossary (house rules only when the profile is authoritative), with the loose conversational-AI rules on assistant surfaces, plus cross-frame terminology drift. No visual, layout, state, or design-system findings. Use for the Figma plugin's Copy check mode, `mode=copy_check`, or a request to check the copy, review the copywriting, do a UX-writing pass, or lint the strings/labels/microcopy.
---

# Copy check

One lens: the words. Every authored string in scope, enumerated and linted.

## Kernel

Read `../critiquing-designs/SKILL.md` completely before evaluating anything. It
is the shared execution kernel and it is authoritative for: scope resolution
(Steps 0a–0c), PRD and baseline handling, authored-vs-context filtering, the
never-critique surfaces, annotations, placeholder suppression, Verify/Ask
routing and the hedge test, severity metadata, the triage matrix and level
gate, anchoring, one-finding-per-annotation, deduplication, and the Step 6 self-check.

This skill owns the copy sweep and rename gate. Read these copy references:

- **`references/content-copy-guidelines.md`** — load eagerly, before rating any
  string. It is the tool that *finds* copy issues, not just the one that
  confirms them; its Quick lint checklist and two-tier (generic / house) rule
  model are the rule set this check applies. Do not paraphrase it from memory.
- **`references/conversational-ai-copy-guidelines.md`** — load eagerly when the
  surface is conversational or agentic.

Then read the team profile at the project root (`team-profile.local/` when it
exists, otherwise `team-profile/`): `profile.json` first, then
**`team-profile/writing-guidelines.md`** eagerly. Load
**`team-profile/glossary.md`** whenever a term needs linting, and always before
proposing any rename. House conventions, preferred terms, and date/time formats
from those files are Verify evidence **only when `profile.json` marks the
profile authoritative**; with an unconfigured profile, restrict verdicts to
the generic tier (visible ambiguity, contradiction, internal inconsistency,
mechanics that change meaning, link purpose, error recovery) and treat voice
preferences and example glossary terms as suggestions or Asks, never violations.

Nothing below restates those rules. Where this file names a severity, it is a
tie-breaker on top of kernel rule 3, not a replacement ladder.

## Active aspects

Enable **Copy & naming**. Disable **Flows & states**, **Data & requirements
fit**, **Visual craft & consistency**, **Accessibility & theming**, and **Task
complexity**. Dimension 5 and the copy side of dimension 2 are the only
dimensions rated; the kernel's Step 3d style sweep does not run.

## Run

For a focused Copy run, stay in this parent context for the entire check. Do
not call `Agent` or `Task`; the dedicated inventory is already the compact
parallelizable artifact, and generic per-frame fan-out duplicates its context.
Combined checks and Pre-handoff follow their own orchestration contracts.

When used inside a combined review, reuse the kernel's confirmed scope and shared
payload. Read a copy inventory only if the shared payload lacks complete strings
or mechanical signals; reuse the kernel's screenshots. Return copy candidates
to its ledger. Do not make a separate staging call or produce the focused Copy
output.

1. For a focused Copy run, resolve scope with `figma_list_frames`; in a combined
   review, use the kernel's confirmed scope.
2. For a focused run, call `figma_read_copy_inventory` once per coherent scope
   root, preferring the section id over dozens of individual frame ids. In a
   combined review, use the shared text payload or read one copy inventory only
   if that payload lacks complete strings or mechanical signals. For a plugin
   whole-page scope, the supplied ids partition sections and standalone design
   containers: cover every supplied container and merge
   their inventories before judging; never read the full page as one root. Require
   `summary.complete: true`; if it is false, re-read only the truncated scope at
   a higher cap before judging anything. Do not parse the payload with Bash,
   `jq`, Python, or a transcription agent — it is already the complete compact
   inventory, and Bash is blocked in headless/plugin runs. If the SDK stores a
   large tool result at a `tool-results/...` path, use `Read` on that exact path.
   Do not call Grep, Glob, Bash, `grep`, `jq`, Python, or another search/parser/
   transcription tool on the stored result; those tools are unavailable by
   design in focused Copy and an attempted call invalidates the run. Read the
   result directly, or use the bounded cached slices below.
   If narrower evidence views are still needed, choose all of them from the
   complete inventory first, then issue them together in one tool-call turn
   (six cached slices maximum). Do not start a second slice round: the MCP
   reuses the complete coherent-root read, but serial model/tool/model loops
   still consume the designer's wait. A blocked-tool attempt invalidates the
   run even if the review later recovers.
3. Enumerate `authoredStrings` **and `instanceSpecificStrings`** before judging
   any of them. Figma REST can omit nested text-override metadata, so a rare
   visible instance string remains a candidate; verify it against its frames,
   siblings, annotations, and the placeholder rules before retaining it. The
   inventory has separated repeated pristine instance internals into
  `componentContextStrings`: never lint one in isolation, but compare them
   against authored/instance-specific strings for terminology drift and against
   glossary-sourced canonical casing. Anchor the single conflict to an authored
   or instance-specific occurrence when possible. This exception never admits
   awkward placeholder/default prose as a finding. Drop placeholder/WIP content
   and anything an occurrence's ancestor annotations identify as illustrative or spec content.
   Designer-overridden instance text remains in `authoredStrings` and is valid
   critique surface. Rarity is a recall safeguard, not proof by itself.
   Then reconcile every entry in `mechanicalSignals`: each deterministic signal
   must end in the internal ledger as **stage**, **ask**, or **suppress with a
   reason**. A signal is only a candidate — verify its rendering, semantic role,
   ownership, and authoritative winner. Never silently drop one. In particular:
   a generic standalone label needs a destination-specific rendered link; a
   case variant must name the same concept; and a status-term variant must refer
   to the same state before it becomes a conflict. For every
   `dateTimeFormatCandidates` entry, verify the rendered timestamp and its
   ownership, then apply the exact `dateTimeWithZone` format from
   `team-profile/glossary.md` when the profile is authoritative and defines it.
   Without an authoritative format, a candidate is only internal-consistency
   evidence: stage it when rendered timestamps in scope format the same kind of
   value two ways, and otherwise suppress it with that reason. Treat the
   listed deviations on one entry as one date-time-format issue. Candidates may
   share a annotation only when their `violations` arrays are identical; distinct sets
   require distinct ledger rows and anchors. Quote the chosen anchor's complete
   original and fix every listed deviation. Do not add a year or zone that was
   absent from that rendered string merely to make it resemble another string.
4. Apply the loaded copy checklist and the conversational and rename rules in
   this skill to every remaining string; record each candidate as stage, ask, or
   suppress with a reason.
5. Run **cross-frame terminology drift** when 2+ frames are in scope — the same
   concept named two ways is the copy finding designers miss most.
6. Finish the admission ledger and rank the surviving candidates **before**
   rendering. For a focused run, make **exactly one** batched `figma_screenshot` call for the
   smallest set of frames/nodes that visually covers the candidates (12 node
   ids maximum). Prefer one containing frame over several text-node crops when
   it proves the same visibility. If more than 12 distinct views would be
   needed, retain the highest-impact, highest-confidence candidates that fit
   and put the remainder in ranked overflow when inventory evidence is
   sufficient — overflow here is a screenshot-slot limit, not a annotation-count cap;
   an overflow candidate with sufficient inventory evidence is still staged.
   In a combined review, reuse the kernel's screenshot batch and do not make an
   additional screenshot call. After the shared batch, make no further inventory,
   read, or screenshot calls: apply the kernel's Step 6 visibility check and
   suppress anything the images do not ground. Don't flag text you can't see.
7. For a focused Copy run, apply the kernel's self-check, then make the single
   staging call. In a combined review, the kernel owns the final self-check and
   staging call.

### Complete-sweep admission ledger

Before drafting, make one internal row per surviving candidate with: exact original,
exact replacement or question, rule/source, owning occurrence, confidence, impact,
handoff disposition, and level. This is a completeness and noise gate, not output.

- Run the mechanical checklist across the whole enumerated inventory before any
  subjective rewrites. Explicitly check typo/case, count agreement, standalone link
  purpose, glossary-canonical casing, and conflicting status/term pairs.
- Build one terminology ledger from authored, instance-specific, and component-context
  strings. Case-only canonical conflicts with an authoritative glossary, PRD, or
  annotation source are Verify findings. Two different domain names with no authoritative winner produce
  exactly one medium-severity `❓` question; UI majority, headers, and sibling frames
  do not source the winner.
- Drop preference-only active/passive, article, tone, and date-format rewrites unless
  they fix a concrete comprehension problem or cite an exact rule/source. Never claim
  a "house" pattern or another surface match without quoted evidence.
- Treat three periods (`...`) and the single ellipsis character (`…`) as
  equivalent in loading or in-progress copy. Never stage or ask about a
  `...` → `…` replacement when that is the only change, even if the source
  guideline shows `…` in its example. A real meaning or state problem may
  still be raised separately.
- Generic action verbs such as `Edit`, `Save`, and `Delete` may stand alone when
  the surrounding page already identifies the object. Do not expand `Edit` to
  `Edit <object>` solely to match a sibling screen; that is a preference, not a
  sourced correction.
- `Retention policy` names the governing rule, while `retention period` or
  `retention window` can name its duration. Do not manufacture terminology
  drift across those different semantic roles. Ask only when two labels name
  the same rendered control or concept.
- In a removed, purged, or redacted state, an identifier that remains visible in
  a breadcrumb or chrome while the list/title masks the same field is not a
  preference-level rename. It is a High retention/privacy contradiction:
  remove or mask the leaked identifier; never restore purged content to make
  the labels match.
- Temporal words such as `earlier`, `later`, `above`, and `below` define a
  subset or boundary; visual order alone does not prove which visible content
  belongs to that set. Copy must not assert a behavioral contradiction or
  rewrite the product's retention semantics without explicit membership
  evidence. If the referent itself blocks comprehension, ask one Medium
  question; otherwise suppress it.
- Copy mechanics and local terminology consistency are normally Medium or Nitpick:
  safe to hand off with a follow-up. Use High only when the wording can materially
  misdirect a task or decision. **Hard cap:** typos, grammar, punctuation, casing,
  count agreement, and local/cross-frame terminology conflicts cannot exceed
  Medium in Copy check unless the exact wording is independently shown to cause
  a wrong/destructive action or block task completion. Do not invent missing
  recovery behavior from copy alone. When uncertain, choose the lower level.
### Final array lint — mandatory

Immediately before the single staging call, lint every draft mechanically:

- **Quote sanity:** the quoted original must actually contain the claimed defect,
  and the replacement must fix it. If the quote already includes the alleged
  punctuation/casing/fix, delete the finding.
- **Ellipsis-only changes:** delete any draft whose sole difference is `...`
  versus `…`, including `Re-syncing...` → `Re-syncing…`.
- **Explicit change:** every verdict contains the exact `Original → Replacement`
  or an equally explicit action verb plus the complete replacement. A quoted
  replacement fragment after a diagnosis is not actionable enough; rewrite it.
- **Mechanical severity:** a candidate originating in `genericStandaloneLabels`,
  `caseVariants`, `statusTermVariants`, or `dateTimeFormatCandidates` cannot be High/Blocker.
  Downrank it to Medium unless separate, non-copy evidence proves that exact wording causes a
  wrong/destructive action or blocks task completion.
- **POV source:** a first-person-POV verdict names the authority in the annotation —
  `per the copy guidelines` is enough, and it is available only when the team
  profile is authoritative and its writing guidelines state a point-of-view
  rule. Without that source, suppress it rather than present a team convention
  as generic taste.
- **Copy-specific ranking:** rank by severity first. Within each level,
  prioritize verified mechanical-signal and whole-inventory checklist findings,
  then grounded cross-frame terminology, then subjective rewrites. Use impact,
  confidence, and handoff urgency to break ties. For date-time findings, prefer
  the candidate with the most violations, then repeated occurrences.

## Agentic surfaces

On conversational or agentic surfaces, lint the **chrome** around the
conversation at full strictness — buttons, placeholders, titles, tooltips — and
apply the loose rules to assistant and user message content. Never mechanically
rewrite illustrative model output; those strings are generated at runtime and
linting them is a known false-positive source. Treat message prose rendered in
an assistant, bot, app, or user bubble as runtime/context content unless an
annotation, PRD, or named canonical script explicitly makes the designer own
that exact string. Runtime/context message prose cannot produce POV,
directional-language, mechanics, or cross-frame terminology findings, and it
cannot supply one side of a terminology comparison. It may still provide
evidence about the surrounding UI's behavior. What still applies there when
designer ownership is sourced:
persona consistency, canonical scripts, response formatting, guardrail
contradictions, the preview → confirm → undo agentic rule, and the AI
disclaimer.

## Renames

Before proposing a domain-term rename, check the authoritative glossary and PRD
for the current term, then source the replacement from an authoritative
glossary, PRD, annotation, or component definition. UI majority and sibling
strings can prove drift but cannot decide the winner. If the replacement is
unsourced, or a glossary collision may be intentional, ask which term is meant
and propose no name. Unsourced variants may be flagged once as a terminology
conflict, with one anchored question and no guessed winner.

## Finding contract

Every finding contains two parts: the original string and the complete replacement. **A rationale is conditional, not required** — when the rule names itself, the rule name *is* the rationale, and spelling it out is the padding that made this check tiring to read.

- **No rationale** on a mechanical fix where the replacement makes the rule obvious: sentence case, end punctuation, a typo, Oxford comma, a numeral, a stray exclamation mark. `'Create New Version' → 'Create new version'` is complete as written. Don't append "for sentence case per the copy guidelines" — the reader can see it.
- **A few words** naming the rule, only when the replacement alone wouldn't reveal it — button length, `Learn more` as a standalone link, directional language, a Latin abbreviation, first-person POV.
- **One sentence** when the issue is clarity, voice, or a missing consequence/recovery — say what the original leaves the reader unsure of.
- **A cited source** on any rename, per the rename gate below. This is the one case where the rationale is mandatory: name where the replacement term comes from.

The kernel's per-level length budget (Step 5) governs the annotation either way; a copy finding that needs more than one sentence of rationale is usually a clarity finding wearing a lint finding's clothes.

## Severity tie-breakers

- **Blocker** — copy contradicts a requirement or guardrail, or makes a
  destructive or core action unsafe.
- **High-Priority** — a materially misleading term, a missing consequence or
  recovery instruction, or an incorrect action label.
- **Medium-Priority** — a clarity, voice, consistency, or mechanics issue with
  real comprehension cost.
- **Nitpick** — preference or micro-typography with no comprehension impact.

## Output

```text
**Copy check**
**Overall:** <one sentence on copy readiness>
**Triage:** <counts and staged levels>
**Findings prepared:** <count by severity; check the plugin's added/updated status for the posting result. Do not describe these as pending or claim the file is unchanged.>

**Copy findings not staged** (below the chosen level, or unanchorable — these exist nowhere else)
1. <level> <element/frame name or state>
   Original: "..."
   Suggestion: "..."

**Terminology questions**
<grounded questions or "None">


```

For a focused Copy run with a pre-answered level gate, collect the admitted annotations into
one final deduplicated array and call `figma_stage_annotations` exactly once. Do not repost
a cross-screen subset that is already in that array. Draft the complete concise final
response **before** that staging call. Once staging returns, do no new analysis or evidence
work: update only the staged/failed counts and immediately return the drafted response.

## Boundary

Do not report layout, visual style, token, component, state, or interaction
findings, and do not emit the nine-dimension scorecard. Never rate the copy
clean without having enumerated and swept every authored text node in scope.
