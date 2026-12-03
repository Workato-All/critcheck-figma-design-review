# CritCheck Comment Report

CritCheck Comment Report runs locally against comments a designer can read in Figma. The core report uses deterministic keyword matching and needs no model. Its only network requests are read requests to `api.figma.com`.

For open-ended theme discovery, semantic nuances and candidate rubrics, use
[`comments:analyze`](comment-analysis.md). That separate agent workflow uses
an explicitly selected model and requires permission to transmit prepared text.
Adding a model key does not change this keyword report's behavior.

![CritCheck Comment Report generated from a synthetic 50,000-comment corpus](images/critcheck-comment-report-synthetic.png)

## Run it

1. Use Node.js 22 or newer and install the repository dependencies with `npm ci`.
2. Create a read-only Figma personal access token with file comment access. For a team pull, it also needs `folders:read`.
3. Copy `.env.example` to `.env` and put the token in `FIGMA_TOKEN`.
4. Save the current team guidelines as Markdown.
5. Run:

   ```bash
   npm run comments:report -- --team YOUR_TEAM_ID --guidelines path/to/guidelines.md
   ```

The team ID is the number in the Figma team URL. Team folder listing uses Figma's v2 folders endpoints, which are not available to public OAuth apps. Figma may require plan or account access for these endpoints. The API returns folders and files visible to the token owner; restricted folders are not included, so the report may not represent the whole team. If team access is unavailable, pass one or more `--file` URLs/keys. For an already exported JSONL corpus, use `--input path/to/comments.jsonl`.

The command creates `data/private/figma-comments.jsonl`, `data/prepared/comment-corpus.jsonl`, `data/reports/critcheck-comment-report.html`, and `data/reports/critcheck-comment-report.json`. All are local and gitignored. It overwrites these default paths on re-run. The prepared corpus retains redacted comment text so `/build-team-profile` can draft candidates; inspect it locally before handing it to any model provider.

Use `--out` and `--json` to choose report paths. Use `--granularity year` for yearly trends. Theme names and keywords are configurable with `--themes themes.json`; the file format is an array such as:

```json
[
  { "name": "Copy", "keywords": ["copy", "wording", "label"] },
  { "name": "Accessibility", "keywords": ["keyboard", "screen reader", "wcag"] }
]
```

Each comment can match several themes or none. Shares use all prepared comments as the denominator, so theme shares can add up to more than 100%. The default preparation step excludes comments shorter than four words and redacts common emails, URLs, tokens, ticket IDs, and phone numbers. Redaction is not guaranteed to catch every identifier.

Keywords match whole words or phrases, including adjacent punctuation; `AI`
does not match `explain` or `failed`. Add plural or inflected variants explicitly
when needed. `--since` is inclusive and `--until` exclusive for both `--input`
and live exports. Boundaries must be `YYYY-MM-DD` or an ISO timestamp with an
explicit timezone, for example `2026-04-01T00:00:00+08:00`. Missing values,
impossible dates, equal bounds and reversed ranges are rejected. Undated
comments are retained without a date filter and excluded when a range is applied.

## What the report means

- **What you comment on most:** keyword-tagged comment counts and share of all prepared comments. It is a vocabulary-based approximation, not a semantic classifier.
- **What tends to get resolved:** the share of comments marked resolved by Figma for each theme. Resolution is a weak signal because open threads may still be live discussions. An unresolved comment is not a failure.
- **What rarely comes up:** quiet theme labels, with small counts and shares suppressed. A quiet theme can mean the system handles it, or that nobody is looking.
- **Where comments and guidelines may diverge:** compares theme keywords against a supplied Markdown guideline file. It identifies possible coverage gaps and overlaps only. It cannot determine whether a comment's meaning contradicts a rule or whether the team follows a rule. Discuss these prompts with guideline owners.
- **Trend:** theme counts by calendar quarter by default, or by year. Dates that are missing or invalid do not appear in the trend.

The JSON summary contains aggregates only. The HTML has no external assets or scripts and omits comment text, names, reviewer IDs, and file IDs. Counts below five are suppressed, including totals and time buckets. No per-person counts or rankings are produced. Pseudonyms exist only in the local prepared corpus and are newly salted on each run; they are not stable identifiers across runs.

To draft standards, run `/build-team-profile data/prepared/comment-corpus.jsonl`. That workflow requires owner approval and keeps observed patterns separate from approved standards. The report itself never changes the team profile.

## Troubleshooting

- `FIGMA_TOKEN is missing`: add it to `.env` or export it in your shell. Never add it to the command arguments.
- Figma returns 403 on team folders: confirm token access and `folders:read`; Figma public OAuth apps cannot use these endpoints. Use authorized `--file` inputs if the team endpoint is unavailable.
- No accessible files found: check the team ID and whether the token owner can see files in that team.
- Most themes are suppressed: the corpus may be small, or the configured keywords may not match the team's language. Review the theme configuration before interpreting the report.
- A possible guideline gap appears: this is a keyword signal, not a confirmed disagreement. Read the relevant guideline and discuss it with its owner.
