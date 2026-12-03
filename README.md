# CritCheck

CritCheck turns your team's Figma comments into review standards, then checks
new designs against them.

Years of review comments record what your team notices, questions, and pushes
back on. CritCheck reads them on your machine, drafts candidate standards with
the evidence behind each one, and lets an owner decide what becomes a rule. A
Figma plugin then reviews new work against those standards and leaves its
findings as annotations on the layers they are about.

A designer picks a scope and one or more checks in the plugin. A backend on
their own machine runs the review with Claude (default) or OpenAI,
using a read-only Figma MCP server, and the plugin adds the findings as Design
Mode annotations that can be resolved, rejected, or deleted.

**Release status:** `v1.0.0`, released under the MIT License.

Originally developed at Workato.

## From comments to standards to checks

CritCheck has no house rules built in. They come from your team's own review
history:

```text
Figma comments → comment report → candidate standards → owner approval → checks on new work
```

1. **Read your comments.** `npm run comments:report` reads the comments your
   read-only Figma token can see, redacts common identifiers, pseudonymizes
   files and reviewers, and writes a local HTML report: what you comment on
   most, what tends to get resolved, what rarely comes up, and where your
   comments and written guidelines may diverge. It needs no model and makes
   only read requests to Figma.
2. **Draft candidate standards.** `/build-team-profile` groups comments by the
   decision they enforce, not by shared words, and drafts candidate rules with
   their evidence: how many comments back each one, from how many independent
   reviewers, over what period, and the counterexamples. A pattern needs at
   least three independent examples before it counts as recurring. A repeated
   requirement with a source becomes a candidate rule; a repeated preference
   stays a suggestion or a question.
3. **An owner approves.** Nothing becomes a rule until the profile owner
   approves, revises, or rejects it. Until the profile is marked
   `authoritative`, checks use a generic method only.
4. **Check new work.** The plugin reviews a flow, frame, or page against your
   approved standards and leaves findings on the layers they are about. Re-run
   the report later to see where practice is drifting.

Get permission before you export comments, and keep them local: `data/` is
gitignored. [Step 3 of the setup guide](SETUP.md#3-teach-critcheck-your-teams-standards)
walks through it. The [comment report guide](docs/comment-report.md) and the
[mining workflow](docs/mining-figma-comments.md) explain each step.

## What it is—and is not

CritCheck is a structured second set of eyes. It inventories screens,
compares versions, reads prototype connections, inspects nodes and renders,
applies a documented rubric, and explains each finding with the evidence it
used. It does not use a live prototype the way a person does, replace usability
research, establish product requirements, audit accessibility compliance, or
make a design decision authoritative.

The built-in checks deliberately exclude accessibility and design-system
conformance auditing. **Customise your check** follows criteria the designer
writes, grounded in what the file shows.

## Checks

| Check in the plugin | Best used for |
|---|---|
| Flow & hierarchy | Flow continuity, action hierarchy, navigation, and recovery paths |
| Simplify | Complexity, duplication, progressive disclosure, and visual noise |
| Copy | Clarity, terminology, action labels, and error copy against your team profile |
| State | Empty, loading, error, success, permission, and destructive states the flow can reach |
| Customise your check | The designer's own written criteria |
| Pre-handoff audit | The four built-in checks together, as a readiness pass |
| Ask about this file | Read-only questions about the current file; never adds annotations |

Up to three focused checks can run together. A review can cover the whole page,
the current selection, or an area the designer describes, and can add a PRD
(pasted text, or a Jira/Confluence link the backend is configured to fetch) and
free-text instructions.

## How it works

```text
Figma plugin ──authenticated local API──▶ backend ──short-lived OAuth token──▶ MCP reader ──▶ Figma REST API
     ▲                                      │
     └──── staged annotations ◀─────────────┘ provider runtime + .claude/skills + team-profile/
```

- The **backend** (`backend/`) owns the Figma OAuth client secret, refresh
  token, and access token, plus the selected model provider key. None reach the
  plugin.
- The **MCP server** (`src/`, built to `dist/`) only reads Figma. Its one
  output tool, `figma_stage_annotations`, validates findings against the
  current file and returns them to the backend. It never changes the file.
- The **plugin** (`figma-plugin/`) receives the staged annotations and writes
  them with Figma's Plugin API. It preserves human annotations, updates an
  earlier CritCheck annotation for the same finding instead of duplicating
  it, and can delete only annotations carrying a CritCheck ID.
- **Rejected** and **resolved** findings are remembered in the Figma file (or on
  the device when the file cannot be written), and later checks hold back the
  same issue on the same layer.

More detail is in [docs/architecture.md](docs/architecture.md).

## Quick start

**New to Terminal?** Start with the [guided setup](SETUP.md#start-here-if-you-do-not-usually-use-terminal).
It explains the accounts you need and includes a setup request for a coding
assistant. Already installed? See [run a check](SETUP.md#8-run-a-check).

**Starting with your comments?** The comment report needs only Node.js and a
read-only Figma token, not the plugin. Go straight to
[step 3 of the setup guide](SETUP.md#3-teach-critcheck-your-teams-standards).

Requirements: macOS or Windows, Node.js 22 or newer, the Figma desktop app, a
Figma OAuth app you create, and an API key for the selected model provider.
The automated tests run on both systems; the Windows differences are in
[SETUP.md](SETUP.md#windows). Other platforms may work but are not supported
claims.

Copy and paste this into Terminal. It downloads the project into a folder
called `critcheck`:

```bash
git clone https://github.com/Workato-All/critcheck-figma-design-review.git critcheck
cd critcheck
```

Working from your own fork? Use its clone URL instead (**Code → HTTPS** on
your fork's GitHub page).

If you already opened this project folder, skip cloning. From the folder
containing this README:

```bash
npm ci
npm run build
npm ci --prefix backend
cp -n .env.example .env
```

Fill in `.env` (never paste these values into chat, a prompt, an issue, or a
screenshot):

```dotenv
ANTHROPIC_API_KEY=
FIGMA_OAUTH_CLIENT_ID=
FIGMA_OAUTH_CLIENT_SECRET=
FIGMA_OAUTH_REDIRECT_URI=http://localhost:8787/oauth/figma/callback
```

Claude is the default review provider. To use an OpenAI Responses API model
instead, set `REVIEW_PROVIDER=openai` and `OPENAI_API_KEY` in `.env`, and leave
`ANTHROPIC_API_KEY` empty. Set `OPENAI_MODEL` to a model your account can use;
it defaults to `gpt-5.3-codex`. The OpenAI path also requires the model's input
and output prices per million tokens (`OPENAI_INPUT_PRICE_PER_1M` and
`OPENAI_OUTPUT_PRICE_PER_1M`) so the backend can estimate spend against the run
budget; see [.env.example](.env.example). Use one `.env` file, the one in this
folder: a `backend/.env`, if it exists, takes priority over it. Compatible gateways can be used
with `OPENAI_BASE_URL` when they implement the Responses API, function calling,
image tool outputs, stateless conversation replay, and token usage reporting.
Requests use `store: false`; reviews and follow-ups work without API-side
stored responses, including for Zero Data Retention organizations.
The OpenAI path uses the same checks and Figma tools, but does not have Claude's
subagent runtime, so checks run one after another. As with any provider,
compare the first reviews against the included review cases before relying on
them for handoff decisions.

Start the backend and leave it running:

```bash
npm start --prefix backend
```

Then in the Figma desktop app choose **Plugins → Development → Import plugin
from manifest…**, select `figma-plugin/manifest.json`, run **CritCheck**,
open **Backend settings**, and choose **Connect Figma OAuth app**. The plugin
shows **Ready** when it is connected.

[SETUP.md](SETUP.md) covers creating the Figma OAuth app, the scopes it needs,
optional settings, and a setup request you can hand to a coding assistant.

## Team profile

Start with the [questions in `team-profile/`](team-profile/README.md). Answer
them with your team or ask Claude Code to walk through one section at a time.
The starter contains no fictional house rules:

- `profile.json`: status, ownership, and authority;
- `review-standards.md`: product and design expectations;
- `writing-guidelines.md`: voice, grammar, terminology, and inclusive-language rules;
- `glossary.md`: preferred and avoided terms;
- `examples.md`: de-identified good and bad examples with rationale; and
- `sources.md`: provenance, license, owner, review date, and conflicts.

Keep `authoritative` set to `false` until the profile owner approves the
answers. Reviews use generic checks in the meantime. The
[setup and approval guide](docs/team-profile.md) explains the process. You can
fill the profile in from the questions alone, or draft it from your team's
Figma comments as described above.

## Learn from your Figma comments

For open-ended, model-assisted discovery, prepare and inspect a local corpus,
then run `npm run comments:analyze`. The agent explores comments and threads,
discovers themes from the data, verifies selection counts with local tools,
and drafts evidence-linked findings and separate candidate design/critique
rubrics. It reports coverage and uncertainty. No data goes to a model without
`--allow-model-data`. Start with the [analysis guide and synthetic walkthrough](docs/comment-analysis.md).

Run a local, keyword-based team report with a read-only Figma token:

```bash
npm run comments:report -- --team YOUR_TEAM_ID --guidelines path/to/guidelines.md
```

It writes a self-contained HTML report and JSON summary under `data/reports/`.
The team folder API requires a read-only token with `folders:read`; Figma does
not make these endpoints available to public OAuth apps. You can also use
`--file` for a selected set of files or `--input` for an existing local export.
Review possible guideline gaps with your team, then run
`/build-team-profile data/prepared/comment-corpus.jsonl` to draft candidate
standards. Owner approval is required before any candidate becomes a rule.
`data/` and `team-profile.local/` are gitignored. See
[the report guide](docs/comment-report.md) and
[the mining workflow](docs/mining-figma-comments.md). The keyword report remains
a deterministic baseline; its theme configuration is separate from agentic discovery.

## Safety and privacy defaults

- The backend listens on `127.0.0.1` only. Binding any other address requires
  `AUTH_TOKEN`, or the backend refuses to start.
- The Figma OAuth app needs read scopes only. Annotations are written by the
  plugin, under the designer's own Figma session, after they ran a check.
- Every staged annotation is revalidated against the current file: file key,
  node existence, annotatable node type, category, and bounds.
- The headless agent is allowlisted to the Figma reader, the skills and file
  reads. It has no shell, and file edits and web access are denied. Reads
  refuse `.env` files, the Figma token file, `data/`, `.git/` and anything
  outside the checkout; Ask about this file cannot stage annotations.
- Usage events are **off**. They are sent only if the backend operator sets
  `EVENTS_URL`, and then only to that endpoint. No endpoint or token ships in
  the plugin. See [docs/security-and-privacy.md](docs/security-and-privacy.md).
- `.env`, OAuth token files, local evidence, prepared corpora, and local
  profiles are excluded from Git.
- Figma URLs are restricted to HTTPS `figma.com`; render downloads are bounded
  by count, scale, time, and bytes.

These controls reduce risk; they do not replace your organization's security,
privacy, legal, procurement, AI-use, and open-source reviews. Read
[docs/security-and-privacy.md](docs/security-and-privacy.md) before using real
company files.

## Development

```bash
npm ci
npm ci --prefix backend
npm run verify
```

`npm run verify` builds and type-checks, runs the MCP, script, and backend
tests, validates the skills, checks plugin safety defaults, scans for private
markers, and checks the package contents. Live Figma checks are opt-in and need
a short-lived access token from a connected backend:

```bash
npm run smoke        # read-only
npm run smoke:stage  # also validates annotation staging; never writes the file
```

Do not run a real review against a production file as a smoke test.

The package remains `private: true`; npm publication is deferred for this
release. `npm run check:release` is a maintainer check that keeps publication
blocked while release-readiness placeholders or reviews remain open.

## Documentation

- [Setup](SETUP.md)
- [Test checklist, including a first-time user walkthrough](docs/testing.md)
- [Architecture](docs/architecture.md)
- [Check modes contract](docs/PROTO_MODES_SPEC.md)
- [Figma plugin](figma-plugin/README.md)
- [Backend](backend/README.md)
- [Team profile](docs/team-profile.md)
- [Mining Figma comments](docs/mining-figma-comments.md)
- [Security and privacy](docs/security-and-privacy.md)
- [Dependency and license review](docs/dependency-review.md)
- [Limitations](docs/limitations.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Release checklist](docs/release-checklist.md)
- [Security policy](SECURITY.md)
- [Support](SUPPORT.md)
- [Roadmap](ROADMAP.md)
- [Changelog](CHANGELOG.md)

## License

MIT License; see [LICENSE](LICENSE). See [NOTICE](NOTICE) for attribution and
third-party notes.

**The Claude Agent SDK is not part of CritCheck.** Use of CritCheck may depend on
the Claude Agent SDK and its platform binaries, which are proprietary to
Anthropic (or the applicable rights holder) and are not included in this
repository. You must obtain them separately and agree to Anthropic's own
[legal terms](https://code.claude.com/docs/en/legal-and-compliance) before you
use them. The MIT License does not cover them. See
[docs/dependency-review.md](docs/dependency-review.md).
