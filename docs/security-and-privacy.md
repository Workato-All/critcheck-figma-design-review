# Security and privacy

CritCheck processes design files, renders, visible text, metadata, version
history, prototype connections, and any PRD text or instructions a designer
adds. Those materials may be confidential and may contain personal data.

## Deployment decision

| Path | Recommendation | Additional exposure |
|---|---|---|
| Plugin + backend on the designer's own computer (macOS or Windows) | supported | local provider key and OAuth client secret; Figma and the selected model provider receive requests |
| Backend shared on a network or hosted | not production-ready | network service, shared credentials, one OAuth identity for everyone, logs, availability, cost abuse |

The backend is single-user: it holds one Figma OAuth connection and runs every
review as that Figma identity. Do not expose it to a network or the internet.
A production shared service needs per-user authentication and authorization,
per-user Figma OAuth, TLS, rate limits, durable isolated jobs, quotas, audit
logs, secret management and rotation, monitoring, incident response, and a new
threat review.

## Secret handling

- Keep `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `FIGMA_OAUTH_CLIENT_SECRET`, `AUTH_TOKEN`, and
  `EVENTS_TOKEN` in `.env` or an approved secret manager.
- `backend/.figma-oauth-tokens.json` holds one person's Figma session. Never
  copy it between machines or people.
- The OAuth app needs read scopes only. Do not add write scopes.
- Anyone who holds the client secret and selected provider key can spend on that
  account; share them only through an approved secret manager and rotate them
  if they reach the wrong person.
- The optional comment-export script (`scripts/export-figma-comments.mjs`)
  does not use the OAuth app. It reads a Figma personal access token from
  `FIGMA_TOKEN` in the environment. Use a short-lived token, keep it out of
  `.env` and shell history, and revoke it afterwards.
- Never send a secret in a prompt, issue, plugin field, profile, corpus,
  screenshot, or container image.
- `.gitignore` and scanners are defense in depth, not a guarantee.

When the OpenAI provider is selected, the backend sends review prompts, Figma
tool results, and screenshot images to the configured Responses API endpoint.
Requests set `store: false` and never use `previous_response_id`. The backend
replays the conversation, including encrypted reasoning and tool results,
instead of retrieving stored responses. This supports Zero Data Retention
organizations without changing their retention settings. Endpoint and gateway
data handling still follow their respective account terms and policies.

For tool turns and follow-up questions, the adapter keeps a private transcript
in backend memory (up to 32 MiB per context). Job polling exposes only whether
a reply is available, never the transcript or continuation handle. The adapter
does not write it to disk. Context is retained with the in-memory jobs (20
recent finished jobs and their continuing replies) and cleared on restart.

## Usage events

Usage events are off by default. Nothing is sent unless the backend operator
sets `EVENTS_URL`. When it is set:

- The plugin learns that from `/health` and posts events to the backend's
  `/events` route, which relays them server-to-server with the operator's
  `EVENTS_TOKEN`. No endpoint or credential ships in the plugin.
- Per-finding events (`finding_rated`, `finding_resolved`, `finding_rejected`,
  `finding_restored`, `finding_rejection_undone`, `finding_copied`,
  `finding_copy_applied`) carry the finding text, layer name, file key, page
  name, check, severity, rating, any written rejection reason, and a random
  per-device install ID. They also carry the plugin's full record of the
  finding as JSON (`raw`), so treat that store as holding finding content.
- Per-run events (`check_started`, `check_finished`, `question_asked`,
  `question_finished`, `findings_posted`) carry checks, scope type, status,
  duration, tool-call counts, error category, and posted/updated/held-back
  counts. A `check_finished` or `question_finished` event also carries the
  model, run cost, sub-agent and failed-call counts, queue time, and the first
  300 characters of any error message. They record only *whether* a question,
  custom check, PRD, or instructions were given, never their text.

Point `EVENTS_URL` only at a store your organization controls, decide its
retention, and tell designers it is on.

## Built-in controls

- exact HTTPS Figma host/path validation, and API calls only to
  `https://api.figma.com`;
- content, node, version, render and local-variable reads pinned to the file
  selected by the backend for this review, including branch-file identity;
  missing pins fail closed and pagination cannot switch files. Library metadata
  lookups stay available because shared team libraries live in other files:
  published component metadata, library file names, and published variable
  definitions (names, keys and types, without values or modes). Only these exact
  endpoints are exempt;
- bounded retries, request deadlines, read node counts, render count, scale,
  bytes, and download time; renders follow at most three redirects and download four at a time;
- loopback-only backend binding unless `AUTH_TOKEN` is set;
- OAuth with one-time state and PKCE; the callback is the only unauthenticated
  route;
- rate limiting on routes that spend model-provider budget or Figma quota, and a
  per-run budget cap (provider-reported for Claude; estimated from configured
  token prices for OpenAI, so keep those rates current). Claude query budgets
  must be finite and positive, and turn limits must be positive safe integers;
  invalid review/smoke configuration fails before an SDK query starts;
- length-limited request fields, and an allowlist for which Atlassian hosts can
  receive Jira/Confluence credentials;
- application-owned system instructions distinguish review skills and designer
  criteria from instructions embedded in design/PRD/tool evidence. These are
  model guidance, with tool and file restrictions enforced independently;
- explicit built-in availability and per-call authorization: the known Figma
  read/staging tools, file reads, skills, and foreground sub-agents. Unknown
  MCP capabilities are denied even when their server name matches. The shell
  is removed (the SDK auto-approves read-only
  shell commands such as `grep -r`, which would bypass any read rule), and file
  writes and web access are denied. File reads refuse `.env` files, the Figma
  token file, `data/` and `.git/`, and anything outside the checkout except the
  run's own saved tool results. Ask about this file cannot stage annotations;
- staged annotations must name only the checks that were run, and are
  revalidated against the current file;
- annotation deletion limited to annotations carrying a CritCheck ID; and
- no annotation bodies in job progress events.

## Residual risks

- A person can select a valid Figma link that the connected Figma identity can
  open but they should not review. The file-key pin prevents the model from
  switching files during a run; it does not grant or establish user authorization
  to select that file. This remains a single-user backend.
- The model sees the content it reviews and may be influenced by prompt-like
  text embedded in a design. System instructions are not a guarantee against
  prompt injection. The runtime restricts file reads to authorized review
  skills, the team profile and this run's saved tool results, and denies shell,
  file-write and unreviewed MCP capabilities. Those permitted references and
  design evidence can still contain sensitive content; findings are visible to
  people with access to the Figma file. Keep credentials out of references and
  designs, and review the output before sharing it. Residual disclosure/output
  risks need a Security decision for the intended deployment.
- The backend accepts requests from the origin `null` by default (how the
  plugin's sandboxed iframe presents itself) and does not check the `Host`
  header. With an empty `AUTH_TOKEN`, a web page open in your browser may be
  able to call the local backend. Browser local-network protections can block
  this, but CritCheck does not rely on them. Set `AUTH_TOKEN`, and enter it
  in the plugin, if you open untrusted pages while the backend is running.
- Annotations are visible to everyone with access to the file.
- Rejected and resolved records, including any written reason, are stored in
  the Figma file as plugin data and are readable through the Figma REST API by
  anyone who can read the file.
- Renders and text can contain private customer or product information even
  when URLs are not logged.
- Heuristic redaction can miss identifiers; comment corpora remain sensitive.
- In-memory jobs are not encrypted, durable, or isolated.
- Dependency and provider behavior changes over time; lockfiles and CI reduce
  but do not remove supply-chain risk.

## Incident response

If a secret is exposed: revoke it at the provider, stop affected processes,
rotate dependent secrets, review provider audit logs, and follow your
organization's incident policy. To revoke Figma access, disconnect in the
plugin's Backend settings and revoke the app in Figma.

If annotations were added incorrectly: use **Delete all findings on this
page**, which removes only CritCheck annotations, and tell affected
collaborators as appropriate.

If private content enters Git: make the repository private if possible, rotate
any secrets, contact the repository owner or security team, remove the content
from current state and history under their guidance, and assume forks and
caches may keep it.

Report product vulnerabilities through [SECURITY.md](../SECURITY.md), not a
public issue.

## Maintainer release checks

- run `npm run check:public` and an independent secret scanner;
- inspect the full Git history and release archive, not only the working tree;
- review dependency vulnerabilities and licenses;
- test annotation staging, update, reject/resolve, and deletion on a disposable
  file;
- verify logs and API responses contain no tokens, local paths, or annotation
  bodies; and
- document accepted residual risk with an owner and review date.
