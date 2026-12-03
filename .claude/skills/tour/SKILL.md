---
name: tour
description: Capability tour for CritCheck's OAuth-backed Figma plugin, review modes, staged annotations posted locally in Design Mode, and read-only Ask workflow.
---

# CritCheck tour

Describe the current plugin without implying that reviews automatically write
to Figma.

| Need | Use |
|---|---|
| Hierarchy, flow, clarity, requirements | Flow & hierarchy check |
| Fewer steps, decisions, or repeated input | Simplify |
| UX writing and terminology | Copy check |
| Empty, loading, error, permission, and other states | State check |
| Your own written criteria | Customise your check |
| Readiness before engineering | Pre-handoff audit |
| Evidence-based question about the current file | Ask about this file |

The backend owns Figma OAuth. The plugin's **Connect Figma OAuth app** control
opens the one-time PKCE authorization flow; the UI never receives client
secrets or access tokens.

Every review is scoped to the current page, selection, or a described area. It
can also take a PRD and a baseline. It returns a summary plus pending
annotations. When the completed job reaches the open plugin, it posts them
locally in Design Mode. Posting preserves human annotations and updates
a matching prior CritCheck finding by stable ID.

Ask about this file is read-only. History, progress, cancellation, and font-size
controls remain available. **Delete all findings on this page**
removes only annotations carrying a CritCheck ID; human annotations
remain unchanged.

House standards, voice, and terminology come from the project's team profile
(`team-profile/`, or a private `team-profile.local/`). Start with the questions
in `team-profile/README.md`, using existing team guidance where available.
Reviews stay generic and evidence-based until the profile owner approves the
answers and marks the profile authoritative. The recommended route is step 3 of
`SETUP.md`: run the comment report, then let `/build-team-profile` draft content
from an approved, privacy-prepared comment corpus.

Never start a review or apply annotations while giving the tour unless the user
explicitly asks.
