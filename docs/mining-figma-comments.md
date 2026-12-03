# Mine Figma comments into candidate team rules

Historical comments can reveal repeated review expectations, language conventions, and process gaps. They are messy evidence—not a ready-made rulebook. This workflow keeps raw data local, removes common identifiers, and requires human approval.

## 1. Obtain authorization

Before exporting anything, confirm:

- you are allowed to access the selected files and comments for this purpose;
- your company permits processing the data with the configured model/provider;
- the selection excludes regulated, customer, HR, security, or highly confidential work unless explicitly approved;
- reviewers and designers have been informed where policy requires it;
- a retention/deletion date and profile approver exist; and
- the output will not be used to rank people or infer individual performance.

Prefer a deliberately sampled set of projects, time periods, stages, designers, and reviewers. A convenient sample can encode the loudest person's preferences.

## 2. Export locally

From the repository root, create `.env` from the example and add a Figma
personal access token with read access:

```bash
cp .env.example .env
# Edit .env and set FIGMA_TOKEN=...
```

The exporter loads this file automatically. A `FIGMA_TOKEN` already exported in
your shell takes precedence. Never commit `.env` or paste the token into chat,
issues, or screenshots.

Use one or more Figma file URLs you are authorized to inspect:

```bash
node scripts/export-figma-comments.mjs \
  --file 'https://www.figma.com/design/FILE_A/Synthetic-example-a' \
  --file 'https://www.figma.com/design/FILE_B/Synthetic-example-b' \
  --out data/private/figma-comments.jsonl
```

To export a date range, use ISO 8601 boundaries. `--since` is inclusive and
`--until` is exclusive:

```bash
node scripts/export-figma-comments.mjs \
  --file 'https://www.figma.com/design/FILE_A/Synthetic-example-a' \
  --since 2026-09-01 \
  --until 2026-11-13 \
  --out data/private/figma-comments.jsonl
```

The script:

- reads the token only from `FIGMA_TOKEN`;
- accepts HTTPS Figma URLs/keys;
- follows pagination only on `https://api.figma.com`;
- retries bounded transient failures; and
- writes a private-permission JSONL file under a Git-ignored path.

It does not make the content anonymous or safe to share.

## 3. Prepare and inspect

```bash
node scripts/prepare-comment-corpus.mjs \
  --input data/private/figma-comments.jsonl \
  --out data/private/prepared-comments.jsonl
```

The preparation step removes short/non-substantive records, redacts common emails, URLs, tokens, ticket-like IDs, and phone patterns, and pseudonymizes file/reviewer/thread identifiers. Manually inspect the output for:

- names and handles missed by pattern matching;
- customer/product codenames;
- rare phrases that identify a person or project;
- screenshots/attachments or quoted private documents;
- sensitive dates, incidents, metrics, or commercial information;
- harassment or interpersonal feedback; and
- text that should be excluded rather than redacted.

Delete unsafe records. Pseudonymization does not prevent re-identification.

## 4. Build the team report

For exploratory, model-assisted analysis rather than predefined keyword
categories, follow [the agentic analysis guide](comment-analysis.md). Use the
prepared corpus only after manual inspection and explicit authorization to
send it to the selected provider. Findings include locally computed selection
counts, evidence IDs, coverage limits and draft rubrics; the agent never edits
the team profile or posts to Figma. The guide includes an offline synthetic walkthrough.

After installing the repository dependencies, run the local report command:

```bash
npm run comments:report -- --team YOUR_TEAM_ID --guidelines path/to/guidelines.md
```

The team pull requires a read-only Figma token with `folders:read`; public OAuth
apps cannot use these folder endpoints. Use `--file` for selected files or
`--input` for a local JSONL export when team access is unavailable. The report
is deterministic and needs no LLM. It writes an HTML report and aggregate JSON
summary under `data/reports/`, and a prepared corpus under `data/prepared/`.
Groups under five are suppressed. The report omits comment text and identity
fields, and labels resolution as a weak signal. Guideline comparison checks
keyword coverage only; it does not establish semantic disagreement. See
[the report guide](comment-report.md) for configuration and limitations.

Before using the prepared corpus with a model, inspect it locally for missed
identifiers and confirm organizational permission. It contains redacted comment
text so the profile skill can evaluate candidate patterns.

## 5. Draft patterns

In Claude Code:

```text
/build-team-profile data/private/prepared-comments.jsonl
```

The skill should output draft candidate rules with counts, counterexamples, confidence, suggested owner, and evidence identifiers. It must not quote private comments verbatim, identify people, or overwrite an approved profile.

Use these distinctions:

| Pattern | Treatment |
|---|---|
| repeated objective requirement with source | candidate mandatory rule |
| repeated preference without approved source | heuristic or question |
| one-off request | do not generalize |
| conflicting reviewer opinions | document conflict; owner decides |
| missing feedback | no inference |
| comments about process rather than design | route to process improvement |

Frequency is not authority. A frequently repeated bad habit can still be wrong; a critical accessibility requirement may be rare.

## 6. Human review and validation

For every candidate:

1. Validate against current design-system, content, accessibility, legal, and product sources.
2. Identify applicability and exceptions.
3. Rewrite it as a testable standard with rationale.
4. Create synthetic positive and negative examples.
5. Have the appropriate owner approve, reject, or label it experimental.
6. Test it against a holdout set not used to discover the pattern.
7. Record owner, source, status, and next review date.

Only then copy approved material into the real team profile and consider `authoritative: true`.

## 7. Delete or retain deliberately

At the agreed date, securely delete raw exports and unnecessary prepared corpora. If the team keeps an evaluation set, retain the smallest de-identified set with documented purpose, access, owner, and review date. Never commit raw exports to this repository.
