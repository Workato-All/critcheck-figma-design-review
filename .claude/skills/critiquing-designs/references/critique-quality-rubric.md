# Critique-Quality Rubric — what makes an annotation good

An annotation is only useful if the designer can act on it and close it. Every annotation this skill stages must satisfy every applicable standard below. **Referenced** and **Scoped** may be not applicable; the other seven always apply to a staged annotation. Use the self-check at the bottom before staging.

| # | Standard | Test | Why it matters |
|---|----------|------|-----------|
| 1 | **Impersonal** | Names the element and the issue — never tags or addresses a person. No `@owner`, no `@Name` | annotations live on the designer's own file; tagging people is out of scope |
| 2 | **Anchored** | Names a specific element/state, not "the screen" | an unanchored note could apply to anything and gets ignored |
| 3 | **Actionable** | Proposes a concrete change or a clear decision to make | a proposal is faster to accept or reject than an open observation |
| 4 | **Reasoned** | States *why* if not obvious, especially for higher-priority annotations — a constraint, use case, contradiction, or consistency point. A straightforward rule or fix can explain itself. | keeps preference from masquerading as a defect |
| 5 | **Referenced** | Points to the existing pattern/component/screen when a relevant reference exists; otherwise not applicable | consistency findings are easiest to close when they name the example to match |
| 6 | **Right-sized** | One issue, within its triage level's word ceiling (nitpick 25 · Medium 25 · High 35 · Blocker 50 — SKILL Step 5); a question when intent is unclear | long annotations get skimmed instead of acted on |
| 7 | **Scoped** | Says which release/stage it applies to when that changes the requested action; otherwise not applicable | scope feedback without a release context tends to linger unresolved |
| 8 | **Closeable** | Ends with a change, decision, or question the designer can close — never a floating observation | bare observations rarely get a reply or a resolution |
| 9 | **Kind** | Warm, low-ego, even in disagreement | e.g. "This feels busy — could we compare it with a simpler version?" (synthetic) |

**Reasoned (#4) and Referenced (#5) are satisfied cheaply, and #6 outranks them.** When the rule names itself — a typo, inconsistent casing between two labels, an off-grid value against an authoritative scale — the rule name *is* the reason, and the fix carries it: no separate why-sentence. Reference at most one screen, and only when it's the sibling that gets it right; the list of other screens sharing the defect is evidence, and evidence doesn't go in the annotation.

## The two standards to weight hardest
**Scoped** (#7) and **Closeable** (#8) are the most commonly missed: scope feedback lingers, and observations without a next step die without a reply. So:
- Always state the release context when it matters ("for V1…", "later we could…").
- Never leave a bare observation. Convert "this looks off" → "this looks off because X; should we do Y?"

## Evidence and safety checks
- **Provable:** can the cited source (visible UI, annotation, PRD, authoritative profile rule, encoded prototype edge) prove the claim? Is visual judgment confirmed in a screenshot?
- **Not already answered:** does an annotation or supplied requirement already answer it?
- **Reversible by a reasonable rule?** If a plausible team convention or product constraint would reverse the finding, make it an Ask or drop it.
- **Proportional severity:** is the level justified by impact and evidence, not by the category alone?
- **Safe:** no raw node ids, secrets, personal attribution, or private source links in the message; simplification preserves consent, recovery, and necessary control.
- **Staged, not applied:** the review stages annotations; the designer's plugin applies them.

## Anti-patterns to never emit
- Praise-only: "Looks good!", "nice!", "LGTM", "clean" — these are not feedback.
- Vague: "this feels off", "not a fan" with no element, reason, or proposal.
- Unanchored: an annotation that could apply to any screen.
- Essay: multi-paragraph critique. Keep it terse.
- Fabricated certainty: asserting how the backend/behavior works when it isn't given — ask instead.
- Borrowed authority: citing a "house style" or "team convention" that no authoritative profile rule or quoted evidence supports.

## Self-check (run silently before output)
For each annotation, confirm all nine applicable standards plus the triage ceiling: nitpick 25 · Medium 25 · High 35 · Blocker 50 words, excluding an optional leading `❓`. Rewrite or delete any annotation that fails. Prefer deleting a weak annotation over shipping filler.
