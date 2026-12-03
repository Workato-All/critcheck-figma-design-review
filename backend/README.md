# CritCheck backend

The backend starts the MCP review process and owns the Figma OAuth
authorization-code flow. It never gives OAuth credentials to the plugin UI and
never writes annotations to Figma during a review.

## Configuration

Create `.env` at the repository root or `backend/.env`:

```dotenv
ANTHROPIC_API_KEY=
# Or choose REVIEW_PROVIDER=openai and configure OPENAI_API_KEY, OPENAI_MODEL,
# OPENAI_INPUT_PRICE_PER_1M, and OPENAI_OUTPUT_PRICE_PER_1M.
FIGMA_OAUTH_CLIENT_ID=
FIGMA_OAUTH_CLIENT_SECRET=
FIGMA_OAUTH_REDIRECT_URI=http://localhost:8787/oauth/figma/callback
AUTH_TOKEN=
PORT=8787
```

`HOST` defaults to `127.0.0.1`. Any other value requires `AUTH_TOKEN`; the
backend refuses to start without it. Both files are loaded. Existing process
environment wins, and `backend/.env`
overrides the root `.env`. OAuth tokens are stored only in the gitignored
`backend/.figma-oauth-tokens.json` by default, with owner-only permissions.
Set `FIGMA_OAUTH_TOKEN_PATH` to an absolute path to keep it elsewhere. The
container uses `/var/lib/design-check/figma-oauth-tokens.json` and sets
`HOST=0.0.0.0`, so it needs `AUTH_TOKEN`; mount persistent storage at
`/var/lib/design-check` so reconnects survive container restarts. The backend
is single-user: one Figma OAuth connection serves every review.

## Run

```bash
npm ci
npm ci --prefix backend
npm run build
npm start --prefix backend
```

`GET /health` returns the active provider, configured key state, and OAuth
authorization status. It does not expose token values or client secrets.

The OpenAI provider uses the Responses API and connects its function calls to
the local Figma MCP server. `OPENAI_BASE_URL` may point to a gateway that
implements the Responses API, function calling, image tool outputs, stateless
conversation replay, and token usage reporting. The configured per-million-token prices are used
for estimated budget accounting; they must match the model and may need updates
when pricing changes. Every request uses `store: false` and requests encrypted
reasoning content for replay. Full output items and tool results are replayed
on each turn, so no `previous_response_id` or API-side response storage is
needed, including with Zero Data Retention enabled.

Read tools use project-relative paths. `/project/` and the shared skill's
reference shorthand resolve within this checkout before the existing file
allowlist is checked. This runtime uses `team-profile/`; the optional
`team-profile.local/` directory remains outside its allowlist. The model is
told which sources are available so it need not probe missing/private profiles.

The generated answer reports **Findings prepared**. The plugin's separate
added/updated status reports the actual write result; an earlier model summary
cannot know whether the plugin has already posted the findings.

Screenshot inputs explicitly use `detail: "high"` so the API applies bounded
image preprocessing. The default `auto` can preserve a large Figma render and
hit the per-image patch limit. Fine copy inspection should use individual
frames or smaller child nodes when a whole-section overview is not legible.

An image-processing rejection no longer aborts the entire review. The adapter
replaces only newly rejected image outputs with an explicit unavailable-image
result and continues using inspected text/structure. Previously accepted
history, encrypted reasoning, and staged findings are preserved. Further
screenshots are disabled for that limited run and its replies. Screenshot
tool failures use the same partial-review path.

The job exposes `partial: true`, a coverage notice, and a visible limited-evidence
label in the plugin. Only findings supported by remaining evidence should be
staged; visual-only claims are omitted. A partial review can validly return no
findings and does not establish a clean visual audit. Authentication, policy,
rate-limit, server, and budget failures remain explicit failures.

The continuation handle is a private in-memory transcript on the job, not an
API response ID. Replies copy the prior history before adding their own turn.
It is never returned through job polling or written to disk by this adapter.
The backend retains 20 recent finished jobs; restarting clears all job context.
Each transcript is limited to 32 MiB; use a smaller selection if it reaches
that limit. A restart requires a new check before asking follow-up questions.

This path does not provide Claude's subagent runtime. It asks the selected model
to run checks sequentially in one context, so assess results against the review
evaluation cases before treating the provider as equivalent.

`/health` also reports `mcpBuild`: `fresh`, `stale` (a `src/` file is newer than
the `dist/` file it compiles to), `missing`, or `unknown`. `dist/` is gitignored
and only rebuilt by hand, so after pulling or editing `src/` run `npm run build`
from the repo root. The backend warns about a stale or missing build at startup
and as a notice on each review; the next review picks up a rebuild without a
restart.

## OAuth routes

All routes except the callback require `x-auth-token` when `AUTH_TOKEN` is set.

- `GET /oauth/figma/start` returns an authorization URL.
- `GET /oauth/figma/callback` exchanges a one-time state + PKCE verifier for
  backend-owned tokens.
- `GET /oauth/figma/status` returns configured/connected state only.
- `POST /oauth/figma/disconnect` deletes the local token record.

The flow requests read scopes only: `current_user:read`, `file_content:read`,
`file_metadata:read`, `file_versions:read`, and `library_assets:read`. Enable
the same scopes on your OAuth app. Enterprise deployments can also set
`FIGMA_OAUTH_INCLUDE_VARIABLES=true` after enabling `file_variables:read`;
variable resolution otherwise degrades safely. Expired access tokens refresh
automatically immediately before the MCP child process starts. The child
receives only the current short-lived access token as
`FIGMA_OAUTH_ACCESS_TOKEN`.

The backend also supplies `FIGMA_REVIEW_FILE_KEY` from the validated review URL
(the branch key for a branch link). Content, node, version, image and local
variable requests are refused for any other file or an absent pin, including
pagination requests and annotation-anchor validation. The model cannot set this
process environment value. Library metadata stays available, because shared team
libraries live in other files: published component metadata, library file names
and published variable definitions (names and types, no values). Selecting the
original file still requires the operator's authority.

The review runtime explicitly exposes only its supported built-in tools and
authorizes each tool call separately. The MCP policy names every reviewed
capability; a newly registered tool is denied until its policy is reviewed.
Ask cannot stage annotations, and focused runs deny subagents at both tool
availability and permission checks. Full reviews retain their foreground
collaboration, skills, references and evidence tools.
The local Figma MCP definitions load eagerly so evidence access does not depend
on a general tool-search built-in; the SDK waits for its local connection at
startup using its documented connect timeout.

Application-owned system instructions keep evidence-supplied commands below the
review workflow; they do not prove prompt injection is impossible. Query budgets
must be finite and positive, and turn limits must be positive safe integers.
Invalid `ASK_SMOKE_BUDGET_USD` or `MAX_AGENT_TURNS` configuration is rejected
before a query starts. Valid overrides and the existing product spend cap remain
unchanged. No live smoke is part of the automated tests.

## Review output

The plugin's **Customise your check** option sends `custom_check` in `modes`
and a required `customCheckPrompt` to `POST /jobs`. The prompt accepts up to
8,000 characters and defines the review criteria. It can run alone or with
other focused checks, subject to the existing three-check limit. The
`custom-check` project skill uses the shared evidence, severity, and
annotation workflow. Custom-only findings use category `custom` and
`source_checks: ["custom_check"]`; shared findings are deduplicated. Rejected
and resolved history is included, and follow-up replies retain the criteria.
The optional `additionalInstructions` from **Anything to add?** is separate
guidance for the selected checks.

The active output MCP tool is `figma_stage_annotations`. It validates the file
key, stable finding IDs, annotation bounds, current node existence, supported
annotatable node types, and category mapping. It returns `pendingAnnotations`
in the completed backend job and does not mutate Figma. Progress events carry
counts only, never annotation bodies.

The plugin posts pending annotations locally through the Figma Plugin API in
Design Mode after it receives a completed review. Ask about this file stays
read-only. It can delete only CritCheck annotations on the current page,
leaving human annotations unchanged.

## Usage events

`POST /events` relays plugin usage events to `EVENTS_URL` with `EVENTS_TOKEN`
in `EVENTS_TOKEN_HEADER` (default `authorization`, sent as a Bearer token). It
is a no-op returning 204 when `EVENTS_URL` is unset, and `/health` reports
`events.enabled` so the plugin sends nothing. A token in the request body is
ignored. Fields are listed in
[docs/security-and-privacy.md](../docs/security-and-privacy.md).

## Test

```bash
npm test --prefix backend
node --check backend/server.mjs
node --check backend/figma-oauth.mjs
```
