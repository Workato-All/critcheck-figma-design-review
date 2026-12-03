---
name: build-team-profile
description: Analyzes an approved, privacy-prepared corpus of Figma review comments and drafts candidate team-profile content — review standards, writing guidelines (including a conversational/agentic section), glossary entries and date/time formats, synthetic calibration annotations, and source notes — for human approval. Use for mining design comments, creating or updating a CritCheck team profile, extracting review patterns, or converting a comment export into reusable design-review rules.
---

# Build a team profile from review comments

CritCheck's review skills take every house rule from the team profile, not
from the skills themselves. This skill drafts that profile from evidence. It
never writes to Figma and never stages annotations.

For teams without a comment corpus, use the questions in
`team-profile/README.md` instead. This comment-analysis workflow is optional.

Work only from a prepared local corpus created by
`scripts/prepare-comment-corpus.mjs` (default output under `data/prepared/` or
the path the user names, such as `data/private/prepared-comments.jsonl`) or an
equivalent approved dataset.

## Confirm authority and privacy

Before reading the corpus, confirm with the user:

- the organization permits this use;
- personal and customer data was removed and the prepared file was manually
  inspected;
- the user understands that content read in Claude Code can be sent to their
  configured model provider; and
- the output will be reviewed and approved by the team that owns the guidance.

Do not read raw exports (for example `figma-comments.jsonl` before
preparation). Do not publish or reproduce reviewer quotes.

## Decide where output goes

- Draft into `team-profile.local/` (Git-ignored) when it exists or when the
  draft contains anything company-specific. Create it by copying the structure
  of `team-profile/` if needed.
- Edit `team-profile/` directly only when the user confirms the content is safe
  to publish.
- Never overwrite a profile whose `profile.json` has `"authoritative": true`
  without the profile owner's explicit approval in this conversation.

## Mine candidates

Group comments by the decision they enforce, not by shared vocabulary. For each
candidate record:

- normalized rule, phrased as a testable expectation;
- product/surface scope and known exceptions;
- support count, independent reviewer count, and time range;
- evidence type (resolved thread, repeated request, explicit standard cited);
- counterexamples or disagreements;
- likely owner;
- confidence; and
- target file (see the map below), or "false-positive guardrail" when the
  pattern is something reviews should stop flagging.

Require at least three independent examples before calling a pattern
recurring. A frequently repeated preference is still not authoritative, and a
rare accessibility or safety requirement may still matter.

## Map candidates to profile files

| Candidate kind | File | Notes |
|---|---|---|
| Evidence policy, review priorities, severity calibration | `review-standards.md` | Keep severity aligned with the kernel's four levels (Blocker, High, Medium, Nitpick) |
| Spacing scale and common spacing references | `review-standards.md` → "Spacing scale" | Numeric values only when the design-system owner confirms them |
| Components and patterns reviewers expect reused | `review-standards.md` → "Component and pattern references" | Name the pattern and where it lives; no private links in a public profile |
| Loaders and other platform-owned states | `review-standards.md` → "Platform-owned states" | Lets State check stay silent on them |
| Voice, casing, punctuation, button grammar, banned words | `writing-guidelines.md` → "House conventions" | One testable rule per line, with scope and exceptions |
| Assistant name, voice, scripts, formatting, guardrails, disclaimer | `writing-guidelines.md` → "Conversational and agentic surfaces" | Only if the product has such surfaces |
| Preferred terms, status labels, date/time formats | `glossary.md` | Include the `dateTimeWithZone` format if the team has one |
| Calibration annotations | `examples.md` | Synthetic, paraphrased — see below |
| Provenance for every rule | `sources.md` | Title, owner, last verified, publication permission |

Libraries that only annotate the canvas (flow markers, spec badges) are not a
profile rule: tell the user to list them in the `EXCLUDED_LIBRARIES`
environment variable instead.

## Draft without leaking the corpus

- Paraphrase; never reproduce comment text, even as an illustrative example.
- Omit reviewer identity, file names, node ids, private links, ticket keys, and
  unreleased product details.
- Write `examples.md` entries as **synthetic annotations in the current staging
  contract**: one finding per annotation, severity named in a separate label
  rather than inside the message, `❓` leading any question, within the
  kernel's word ceilings (nitpick and Medium 25, High 35, Blocker 50), no raw
  node ids. Pair each with one line on why it works or fails.
- Separate observed practice from approved standard.
- Preserve dissent and exceptions rather than averaging them away.

## Human gate

Present the candidates grouped by target file, each marked approve, revise, or
reject, and wait for decisions. Only write files after explicit approval, and
write only the approved candidates.

When writing:

1. Keep every new rule marked with its scope and a `sources.md` entry.
2. Keep `profile.json` at `"authoritative": false` and `"status"` at `draft`
   until the named profile owner approves the complete
   profile and supplies a `lastReviewed` date. Only that owner's approval in the
   conversation permits setting `"authoritative": true`.
3. Tell the user that reviews treat house rules as suggestions until then, and
   that `npm run check:public` should pass before any public commit.

## Output

Report: corpus size used, candidates by target file with counts and
confidence, rejected or conflicting patterns, the files written (or "none —
awaiting approval"), and the remaining steps to make the profile authoritative.
