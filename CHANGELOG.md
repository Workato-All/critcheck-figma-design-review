# Changelog

This project follows semantic versioning. Dates are UTC.

## [Unreleased]

## [1.0.0] - 2026-12-04

### Added

- Figma plugin that runs checks from inside Figma and adds findings as Design Mode annotations: Flow & hierarchy, Simplify, Copy, State, Customise your check, Pre-handoff audit, and Ask about this file.
- Local backend that runs reviews headless with the Claude Agent SDK and owns the Figma OAuth authorization-code + PKCE flow.
- Read-only Figma MCP server with frame, page, check-specific inventory, prototype, version, diff, and screenshot tools, plus `figma_stage_annotations`, which validates findings without changing the file.
- Rejected and resolved findings remembered in the Figma file and held back from later checks; restore from history.
- Optional Jira/Confluence PRD resolution with a host allowlist.
- Claude Code skills for each check, onboarding, tour, Q&A, and building a team profile.
- Comment report (`npm run comments:report`): a local, keyword-based HTML report of what a team's Figma comments cover, what gets resolved, and where comments and guidelines may diverge.
- Comment analysis (`npm run comments:analyze`) and the `/build-team-profile` skill, which draft evidence-linked candidate standards for owner approval.
- Synthetic non-authoritative team profile and authorized comment-mining workflow.
- OpenAI as an alternative review provider (`REVIEW_PROVIDER=openai`).
- Windows support alongside macOS, with the automated checks running on both in CI.
- Public security, privacy, limitations, support, contribution, and release documentation.

### Safety

- Figma OAuth requests read scopes only; annotations are written by the plugin under the designer's session.
- Backend binds `127.0.0.1` and refuses a non-loopback address without `AUTH_TOKEN`.
- Usage events off unless the operator sets `EVENTS_URL`; no endpoint or token ships in the plugin.
- Annotation deletion limited to annotations carrying a CritCheck ID; human annotations preserved.
- Strict Figma/API/render URL validation, bounded inputs/downloads/retries, current-node validation before staging, and headless tool allowlisting.

The version is a placeholder until the tag is actually created.
