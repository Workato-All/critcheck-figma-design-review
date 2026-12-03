# Architecture

CritCheck separates deterministic Figma access from review judgment, and
review from writing to the file.

```text
Figma plugin UI (figma-plugin/ui.html)
  │ localhost HTTP (+ x-auth-token when AUTH_TOKEN is set)
  ▼
Node backend (backend/server.mjs) — one in-memory job queue
  │ provider runtime, allowlisted tools, per-run budget accounting
  ▼
.claude/skills + team-profile/ + MCP reader (dist/index.js)
  │                                  │ short-lived OAuth access token
  ├────────────────────────────────▶ Anthropic or OpenAI API
  └────────────────────────────────▶ Figma REST API (read only)

completed job ──pendingAnnotations──▶ plugin main thread (figma-plugin/code.js)
                                       └─ node.annotations via the Plugin API
```

## Components

**Plugin.** `ui.html` collects scope, checks, PRD, and instructions, starts and
polls jobs, shows progress, and renders findings. `code.js` runs in Figma's
main thread: it reads the current file and selection, writes annotations, and
stores rejected/resolved records as plugin data. The plugin stores only its
backend URL, optional backend access token, an install ID, and job references
in Figma client storage. It never sees a model-provider key or Figma OAuth
credentials.

**Backend.** Owns the Figma OAuth authorization-code + PKCE flow and token
refresh, provider keys, the job queue, and prompt assembly for each check
(`modes.mjs`). It starts one MCP child per review and passes only the current
short-lived access token as `FIGMA_OAUTH_ACCESS_TOKEN`. `agent-config.mjs`
decides tool permissions programmatically; there is no human in the headless
session. Progress events carry tool names and counts, never annotation bodies.

**MCP reader.** Read tools list frames, read page structure, read
check-specific inventories (flow, simplify, copy, state), read prototype
graphs, list versions, diff against a version, and render bounded screenshots.
`figma_stage_annotations` is the only output tool: it validates file key,
stable finding IDs, issue keys, bounds, current node existence, annotatable
node type, and category, then returns `pendingAnnotations` without touching
the file.

**Skills.** `.claude/skills/` holds the review workflow, rubric, and each
check's method. `team-profile/` holds adopter-owned standards and language.
Generic behavior belongs in skills; team-specific rules belong in the profile.

## Write path

1. The designer runs a check from the plugin.
2. The plugin sends the current page's rejected and resolved history with the
   request; the backend and skill hold back matching issues.
3. The agent reads evidence, drafts findings, and calls
   `figma_stage_annotations` once.
4. The backend returns validated `pendingAnnotations` on the completed job.
5. The open plugin applies them with `node.annotations`. Human annotations are
   preserved. A stable CritCheck ID updates the earlier annotation for the
   same finding. A finding on an unsupported node type climbs to the nearest
   annotatable container, and the plugin reports where it landed.
6. Canceling or a failed review leaves the file unchanged.

For OpenAI image-processing failures, a review may complete with `status: done`
and `partial: true`. The backend preserves validated staged findings and lets
the model continue checks supported by text/structure. The plugin displays the
visual-evidence limitation and applies only the completed job's validated
findings through the same path. Canceled or otherwise failed jobs still expose
no pending annotations. Earlier accepted image/response history stays intact;
only newly rejected images are replaced with explicit unavailable results.

## Data stores

| Location | Contents | Retention |
|---|---|---|
| `.env`, `backend/.env` | provider key, OAuth client credentials, settings | until the operator deletes or rotates them; Git-ignored |
| `backend/.figma-oauth-tokens.json` | one person's Figma OAuth tokens, owner-only permissions | until disconnect; Git-ignored |
| Figma file | annotations, rejected/resolved records as plugin data | controlled by the file's owners |
| Figma client storage | backend URL, access token, install ID, job references | per device |
| backend memory | active queue, recent finished jobs, and private OpenAI conversation history for tool turns and replies | process lifetime; 20 recent finished jobs |
| Anthropic | request context for the run | per your Anthropic account terms |
| OpenAI / configured Responses API gateway | request context replayed with `store: false`; no stored-response continuation | per your endpoint/account data-retention policy |
| events endpoint | only if `EVENTS_URL` is set; see security doc | operator-controlled |
| `data/private/` | optional raw/prepared comment corpus | user-managed; Git-ignored |
| `team-profile.local/` | optional local team material | user-managed; Git-ignored |

There is no database, and no telemetry unless the operator configures it.

## Extension boundaries

- Generic review behavior belongs in `.claude/skills/`.
- Team-specific standards belong in a team profile, not the generic rubric.
- Figma transport, validation, simplification, and staging belong in `src/`.
- Keep secrets and rubric logic out of the plugin.
- A hosted or multi-user service needs its own architecture and security
  review; the backend is single-user and in-memory.
