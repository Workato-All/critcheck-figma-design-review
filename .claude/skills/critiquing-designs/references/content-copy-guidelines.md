# Copy review method

Generic method for evaluating **copy** in a design. It contains no house style. A team's own conventions — voice, casing style, punctuation, button grammar, banned words, preferred terms, date formats — live in the team profile (`team-profile/writing-guidelines.md` and `team-profile/glossary.md` at the project root; `team-profile.local/` takes precedence when present) and are enforced **only when `profile.json` marks the profile authoritative**.

**How the checker uses this:** most copy checks are **Verify** — the text is in the file, so flag a concrete fix (typos, count agreement, a label that drifts from its sibling, a link that hides its destination). A few are **Ask** — they depend on context the file can't show (is this the same term used elsewhere? is this tone right for the stakes?); raise those as questions. Copy findings map mainly to rubric **dim 5 (Naming & terminology)** and the copy side of **dim 2 (Interaction, behavior & states)**.

> When a rule is ambiguous for a specific scenario, trust judgment — don't block progress on perfection.

---

## Two tiers of rules

| Tier | Source | Applies | Verdict strength |
|---|---|---|---|
| **Generic** | this file | always | Verify when the file proves it |
| **House** | the profile's `writing-guidelines.md` and `glossary.md` | only when the profile is authoritative, and only in the scope each rule states | Verify, citing the guideline ("per the copy guidelines") |

With an example or non-authoritative profile, a house convention may at most shape a suggestion phrased as a decision, or an Ask. Never call a string a violation of a voice, casing style, or term preference that no authoritative source defines. Internal inconsistency is different: two strings in the reviewed scope that name or format the same thing two ways are visible evidence on their own.

---

## Quick lint checklist (Verify — generic tier)

- **Typos and grammar that change meaning** — misspellings, doubled words, wrong word ("loose"/"lose"), broken agreement.
- **Count agreement** — `1 tools`, `0 item`, `2 result` → the number and noun agree.
- **One convention per element type within scope** — if most buttons in the scope use one casing style and one button uses another, that drift is visible evidence; flag the outlier. Which style wins comes from the authoritative profile, or else from the visible majority **only for mechanics** (casing, punctuation), never for domain terms.
- **Legitimate UPPER CASE — not violations:** formula/logic keywords (`IF`, `AND`, `OR`, `TRUE`, `FALSE`), environment or release badges (`BETA`, `PROD`, `DEV`), and standard acronyms (`API`, `URL`, `CSV`, `SSO`, `JSON`).
- **Questions end with `?`.**
- **Link purpose** — a link's text should say where it goes. A standalone "Learn more" / "Click here" / "here" whose purpose cannot be determined from the same text run is a finding; suggest descriptive anchor text ("Learn more about [topic]"). It passes when it trails a complete sentence **in the same text run** ("Usage is counted per run. Learn more"). Do not assume unseen surrounding context makes it OK.
- **Progress-state copy** — ellipsis (`…` or `...`) belongs on loading / in-progress text ("Loading details…"). The two glyph forms are equivalent for critique: do not suggest replacing three periods with the single character when that is the only difference.
- **Terminology consistency** — the same concept named two ways within scope is a finding; which name wins needs a source (see the kernel's rename gate).
- **User-voice acknowledgements are first person by design** — "I understand", "I agree to the terms", "Yes, delete it — I understand this can't be undone" speak as the *user*. Never rewrite them into system voice, even if a house rule bans first person for system copy.

## House conventions (only from an authoritative profile)

These are common decisions a team's `writing-guidelines.md` may record. **Do not enforce any of them from this list** — check the profile, quote its rule, and stay within its stated scope:

- casing style (sentence case vs title case) and its exceptions;
- end punctuation by element type (headers, body, tooltips, single phrases);
- exclamation marks, "please"/"sorry", humor;
- list commas (serial comma) and numerals vs spelled-out numbers;
- abbreviations (Latin abbreviations, unit short forms);
- point of view (whether the system may say "I"/"we");
- active vs passive voice;
- button grammar (length, verb-first, articles);
- directional language ("below", "to the right");
- reading-level target;
- canonical action words (for example Cancel vs Abort, Turn on vs Enable) and date/time formats from `glossary.md`.

## Voice and tone

Use the profile's voice description when it is authoritative. Otherwise apply only the generic, low-controversy principles — lead with what the user cares about, surface the actual data a decision needs, keep friendliness in service of the task — and raise tone concerns as Asks ("is this tone right for a destructive moment?"), never as verdicts.

---

## Messages (generic patterns — flag a gap only when it costs comprehension or recovery)

**Confirmations**
- The header names the action being confirmed (not only "Are you sure?").
- The body states the consequence/impact briefly; destructive actions say whether recovery is possible and, for bulk actions, how many items are affected.
- No two competing primary CTAs; the secondary action is an unambiguous exit. When the primary action is itself a cancel, avoid a "cancel the cancel" pair.
- Acknowledgement controls speak as the user (see the checklist).

**Empty states**
- Name the empty state; say what to do next or what a populated state will show; include an action when one is possible.
- Instruct when the user must act; explain when the content depends on something else.
- Distinguish "nothing here yet" from "nothing matched your filter" and from "you don't have access".

**Errors**
- Say what happened (or didn't) and the immediate next step when it is known; optionally why.
- Place the message near the cause; put accountability on the system, not the user.
- Don't show errors prematurely (for example, format errors mid-typing).
- A bare "Error" or "Something went wrong" with no next step is a finding when a next step is known; which runtime errors exist is engineering's answer — ask.

**Instructional copy**
- Steps in sequential order; lead with the destination.
- Many steps → a numbered (ordered) or bulleted (unordered) list.

---

## Canonical terms

Canonical action words, status labels, and date/time formats live in the team profile's `glossary.md`. Use them as Verify evidence only when the profile is authoritative; otherwise a mismatch with the example glossary is at most an Ask.
