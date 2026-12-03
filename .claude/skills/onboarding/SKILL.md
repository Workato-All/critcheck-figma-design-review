---
name: onboarding
description: First-run onboarding for CritCheck. Explains the backend-owned Figma OAuth setup, automatic local annotation posting in Design Mode, review scopes and checks, and metadata-scoped annotation deletion.
---

# CritCheck onboarding

Guide the user through the plugin workflow. Do not ask them to create or paste
a Figma personal-access token.

1. Confirm they have set the key for their chosen provider (`ANTHROPIC_API_KEY`,
   or the OpenAI settings in `SETUP.md`), `FIGMA_OAUTH_CLIENT_ID`,
   `FIGMA_OAUTH_CLIENT_SECRET`, and `FIGMA_OAUTH_REDIRECT_URI` in `.env` or
   `backend/.env`, then started the backend.
2. Have them import `figma-plugin/manifest.json` in Figma desktop and open it
   in Figma Design Mode.
3. In Backend settings, have them enter the backend URL and optional
   `AUTH_TOKEN`, then select **Connect Figma OAuth app**. Explain that client
   secrets, refresh tokens, and access tokens stay in the backend.
4. Explain the review lifecycle in one sentence: the review reads the file and
   stages validated annotations; when the completed job reaches the open plugin,
   it posts them locally in the current Design Mode.
5. Show the current choices: Flow & hierarchy, Simplify, Copy, State,
   Customise your check, or the exclusive Pre-handoff audit. Explain whole-page and selection scope, severity
   selection, optional baseline, PRD context, history, cancellation, and Ask
   about this file (chat-only).
6. Mention that **Delete all findings on this page** removes only
   annotations carrying a CritCheck ID; it never removes human
   annotations.

7. Mention that reviews read house rules from `team-profile/` (or a private
   `team-profile.local/`). Start with the questions in `team-profile/README.md`;
   help the team answer one section at a time using their existing guidance.
   Reviews stay generic until the profile owner approves the answers and sets
   `authoritative: true`. The recommended route is step 3 of `SETUP.md`: run the
   comment report, then let `/build-team-profile` draft answers from an
   approved, prepared comment corpus.

Never trigger a real review or annotation apply as part of onboarding without
the user's explicit request. Never print or repeat secret values.
