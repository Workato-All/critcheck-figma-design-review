# Exploratory comment analysis

`npm run comments:analyze` runs a model-driven investigation of an inspected,
prepared corpus. The agent chooses what to read, searches freely, follows
threads, measures selections and refines findings. There is no supplied theme
taxonomy. Naming or data-model nuances are investigated when supported, with
separate candidate design-evaluation and critique-quality rubrics as possible
outputs. The existing `comments:report` command remains a keyword baseline.

The agent has bounded tools for inventory, paged/thread reading, context counts,
source quarantine, finding-specific coding and draft submission. It cannot run
shell commands, read arbitrary files, browse, post to Figma or change a profile.
Each finding has its own free-form definition and reviewed scope. Every
non-quarantined scope record is assigned once to support, qualifier/exception,
contradiction, unrelated or uncertain. These are evidence relationships, not a
predefined theme taxonomy. The report derives citations and counts from that
coding; a whole-corpus context count cannot be attached to a finding.

A separate, fresh model request receives each source text directly beside its
assigned relationship and rationale. It checks source/rationale fidelity
(including inverted conditions and mistaken attribution), unsupported
claims, instruction contamination, temporal interpretation and independence.
Material concerns go back to the analyst for repair. Rejected source
relationships require new coding before resubmission, while prose-only
concerns can be repaired without changing valid counts. Repeating an existing
quarantine does not invalidate unchanged coding. At most three such
reviews are allowed, using the same configured provider/model. This adds paid
requests and can still miss errors: neither structural checks nor model review
guarantee semantic correctness. The JSON preserves review feedback and usage.

## Prepare, inspect, then authorize

From the project root, install dependencies with Node 22 or newer:

```sh
npm ci
node scripts/prepare-comment-corpus.mjs --input data/private/comments.jsonl --out data/prepared/analysis.jsonl
```

The input to analysis must be the prepared JSONL schema, not raw exports, CSV,
or the aggregate JSON summary. Duplicate record IDs, unexpected metadata and
empty corpora are rejected. The preparation command also accepts CSV/JSON
source files. Use exporter date boundaries before preparation when selecting
specific days: the prepared schema retains months only.

Inspect the prepared file in your editor. Pattern redaction can miss names,
private product details and rare identifying phrases. Obtain the permission
appropriate to your data/provider before transmitting it. Model runs send
prepared text, pseudonymous metadata and any `--context` file to the selected
provider; a provider key by itself does not authorize transmission.

Start with a local preflight, which needs no provider key and makes no requests:

```sh
npm run comments:analyze -- --input data/prepared/analysis.jsonl --dry-run --out data/reports/exploration
```

It writes `exploration.plan.json`: corpus size, distinct normalized messages,
month coverage, input fingerprint, selected provider/model and run bounds.
The plan contains no comment text. A missing model is allowed for preflight.

In `.env`, select `COMMENT_ANALYSIS_PROVIDER=anthropic` or `openai`, set
`COMMENT_ANALYSIS_MODEL` to a model your account permits, and fill only the
corresponding `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. Shell values take
precedence. There is no silently chosen model. Flags `--provider`/`--model`
override those settings; keys are never command-line arguments. OpenAI GPT-5
analysis defaults to medium reasoning for multi-step coding and review; other
models keep their provider default. `COMMENT_ANALYSIS_REASONING_EFFORT` can
override this for a compatible OpenAI model. The preflight, progress log and
report disclose the effort; unsupported settings fail rather than switching
models. Reasoning consumes output tokens within the per-request cap. See
[OpenAI reasoning guidance](https://developers.openai.com/api/docs/guides/reasoning).

After inspecting and authorizing the selected data, run:

```sh
npm run comments:analyze -- --input data/prepared/analysis.jsonl --allow-model-data --out data/reports/exploration
```

Optional `--context priorities.md` supplies questions, glossary context or
owner-known constraints. It is treated as context, not verified findings.
Use questions such as “what decisions about field provenance or terminology
recur?” rather than a mandatory category list. The agent must not reproduce
historical percentages or infer an accessibility gap from silence.

## What is written

New plans/reports use `schemaVersion: 2`. Older reports remain readable as
artifacts but do not satisfy the new coding/review checks. Re-run analysis
with a new output prefix rather than treating old counts as validated themes.


- `exploration.md`: the exploratory narrative, discovered findings, exact
  coded scope metrics, month denominators, evidence roles, caveats and candidate rubrics/examples.
- `exploration.json`: the same structured draft plus measurement queries,
  delivered IDs, exclusions, source coding, input fingerprint, provider/model,
  phase-tagged usage, semantic reviews and tool-call audit.
- `exploration.plan.json`: the local preflight manifest.
- `exploration.incomplete.json`: an incomplete audit if the model fails or
  exhausts its bound; the command exits 1 and does not accept a report.

Files are replaced with owner-only `0600` permissions and are gitignored under
`data/`. Custom output paths are your responsibility. Reusing an output prefix
overwrites successful outputs; a failed rerun leaves earlier successful files
intact, so check the exit status and incomplete audit before reading them.
Successful reruns remove the old incomplete audit. Analysis outputs are local
research drafts, not the keyword report's suppressed aggregate-only export:
they include evidence pseudonyms and model-generated paraphrases, and need
review before sharing. No raw tool transcript or provider key is written.

## Counts, coverage and uncertainty

`measure` provides context-only counts, including literal text matches; these
cannot substantiate findings. `measure_finding` counts the supplied coding in
an explicit scope of at most 120 delivered records. Read tools include short
`sourceRef` integers to reduce copying errors; source references resolve to
original prepared record IDs and must have been delivered. The final audit
retains both the original calls and the resolved coding. Topic discussion includes
support, qualifiers and contradictions; it is not a count of confirmed defects
or agreement. Scope denominators include quarantined/unrelated/uncertain
records, with their counts shown separately. Once a corpus of at most 120
records is fully delivered, every submitted finding must use the entire corpus
as its scope; excluding quarantined records from the denominator is rejected.
Partial delivery and larger corpora can use explicit smaller scopes. Prepare
a separately selected input for a focused follow-up. Smaller scopes are labeled as
selected records, never whole-corpus prevalence. The analyst can explicitly use `unrelatedIds:null` to affirm that all unlisted,
non-quarantined scope records are unrelated; the tool expands that complement
locally. Uncertain records remain explicit. This avoids ID-copying errors but
is still model coding, never machine-inferred semantic truth. Changing quarantine requires
recoding; quarantined sources cannot support findings, rubrics or examples.

Each finding has a calculated month table showing topic/scope counts, the
full corpus month count, separate evidence roles and distinct topic messages.
Temporal prose references these measurements. Comparisons remain descriptive:
month counts do not measure product exposure, severity, causality or trends
adjusted for sampling and recency. Partial scopes can have different month
coverage; check the denominator before comparing percentages.

Exact normalized duplicates share a message-group identifier and repeat count.
Repeated records count as comments, while distinct messages are also shown.
Different IDs, reviewer pseudonyms or wording never establish independent
incidents. Near-duplicates, copied decisions and shared underlying incidents
can remain even after exact normalization. Quarantining a message also
quarantines its exact normalized repeats.

Coverage counts complete comment records delivered through read tools,
including paginated query/thread reads. Counts alone do not mark records as
read. Delivery is not proof of model comprehension. Every report has a
programmatically generated coverage banner, including unseen month counts in
JSON. A separate finding-representation banner counts how many non-quarantined
delivered comments appear in the submitted findings and how many do not. This
is not a completeness score: additional substantive families can remain even
with full delivery and valid per-finding coding. Partial coverage cannot support an assertion that every comment was
semantically classified. For a large corpus, inspect different month strata
and negative cases, then validate emergent interpretations on an independently
selected holdout before generalizing. There is no automatic full-corpus
classification or statistical weighting from the explored sample.

The prepared schema has month dates and a resolution boolean, not exact
resolution timestamps, confirmed titles, role or join dates. Exact turnaround
times and first-90-day/seniority comparisons cannot be derived. Resolution is
a weak signal. Preserve disagreements; silence on accessibility may reflect
design-system coverage. Model prose and semantic labels remain unverified;
the locally calculated coding metrics do not make a causal or policy claim.

The default is at most 24 model turns; `--max-turns` accepts 1–100. All runs
allow at most 128 analyst tool calls, at most 8 in a turn (at most two finding
codings), plus at most three separate semantic-review requests. Three structurally invalid
report submissions stop repair with an incomplete audit. Review packets
contain all cited topic source records and up to 120 delivered source records
in total; larger delivery is explicitly marked as partial review. Reports with
over 120 relevant source records must reduce scope. Runs use read pages of at most 40
records/roughly 24 KB (one complete long record can exceed the byte target),
6,000 model output tokens per request (16,000 for OpenAI reasoning-enabled
requests; this includes reasoning tokens), a 4 MiB serialized
conversation and 60 seconds per request (120 seconds for reasoning-enabled OpenAI requests). The corpus limit is 64 MiB and each
prepared message must be at most 16,000 characters. Bounds can produce an
incomplete run or partial coverage; they are not a dollar budget. Model input
history is resent each turn, so use a small synthetic slice first and your
provider's account spending controls for live runs.

OpenAI uses [Responses function calling](https://developers.openai.com/api/docs/guides/function-calling),
`store: false` and encrypted reasoning replay. Anthropic uses the
[Messages tool loop](https://platform.claude.com/docs/en/api/http/messages).
Only official provider endpoints are called; redirects are refused. Provider
retention policies and account rules still apply; `store: false` is not a
claim that no provider ever retains data. This CLI does not use an installed
Claude Code subscription or the plugin/backend's job session.

After review, `/build-team-profile` can turn an approved interpretation into
candidate profile content. Packaging a reusable skill or wiring a new feedback
agent remains a later, reviewed task. Analysis never grants those changes
authority automatically.

## Manual testing with safe sample data

See [the complete testing walkthrough](comment-analysis-testing.md) for exact
setup, offline regressions, synthetic preflight, optional authorized model
smoke tests and expected results.
