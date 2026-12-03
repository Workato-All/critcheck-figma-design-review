# Configure a team profile

The bundled `team-profile/` is a questionnaire for your team, not a set of
example policies. Start with [the questions and Claude Code setup prompt](../team-profile/README.md).

Use existing team documents and answers to draft decisions in the matching
files. Leave unknowns open; you do not need to answer every question to start.
Each decision should state what to do, where it applies, exceptions, and a
source or owner. Unanswered setup questions never become review criteria.

Drafting from your team's Figma comments is the recommended route: the
[comment workflow](mining-figma-comments.md) and `/build-team-profile` skill
suggest candidate answers, with evidence, for the team to review. Answering the
questions without a comment export also works.

## Governance first

Name these roles before making the profile authoritative:

- profile owner;
- design-system owner;
- content-design/writing owner;
- accessibility owner;
- approver for product-specific rules; and
- review date or cadence.

Keep `profile.json` set to `"authoritative": false` while content is drafted or disputed. During that period, reviews should call local guidance a suggestion and surface conflicts instead of claiming a violation.

## Fill each file

### `profile.json`

- Fill in `organizationName` and `profileOwner`; both start unset.
- Set `status` to a team-defined lifecycle such as `draft`, `approved`, or `deprecated`.
- Add owners/contact routes using public or local-safe identifiers.
- Choose the default posting level; this is a preference, not consent to post.
- Keep every file pointer relative and inside the profile directory.
- Set `authoritative: true` only after recorded approval.

### `review-standards.md`

Write testable expectations with rationale and scope. Prefer “A destructive action names the object and offers a safe exit” over “Be clear.” For each rule, record:

- ID and short name;
- when it applies and does not apply;
- user/business impact;
- acceptable evidence;
- exceptions;
- owner and source; and
- last review date.

Separate mandatory requirements from heuristics and preferences.

### `writing-guidelines.md`

Cover voice, sentence construction, labels, instructions, errors, success messages, inclusive language, localization, and accessibility. Link to primary public sources when using external guidance. Project-specific product terminology takes precedence over a generic public style guide.

### `glossary.md`

Use columns for concept, preferred term, avoid, context, and source. Do not turn temporary campaign copy or one person's preference into permanent terminology.

### `examples.md`

Add approved, de-identified examples when available. Include why an example is good/bad and which rule it demonstrates. Leave this file as setup questions until the team has useful examples.

### `sources.md`

For each source record title, URL/location, owner, license/usage permission, accessed/reviewed date, applicable scope, and precedence. Never copy private source material into the public profile.

## Conflict order

Unless the team explicitly defines another order:

1. current, explicit project requirement;
2. approved team/product standard;
3. applicable legal/accessibility requirement;
4. attributed public guidance;
5. generic CritCheck heuristic.

Report unresolved conflicts rather than choosing silently.

## Quality gate

Before approval, test the profile against at least:

- three cases that should trigger each mandatory rule;
- two cases that look similar but should not trigger it;
- a project-requirement conflict;
- a localization/accessibility edge case; and
- an outdated-rule scenario.

Reviewers should agree on interpretation and severity. Record disagreements as clarifications or exceptions.

## Keep local material out of the public repository

If a profile contains private company information, keep it under `team-profile.local/` or in a separate private repository and configure your working copy accordingly. That directory is Git-ignored here. Run `npm run check:public` before any public commit, but do not rely on one scanner as your only review.
