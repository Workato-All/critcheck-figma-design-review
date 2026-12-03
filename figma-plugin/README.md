# CritCheck Figma plugin

Import [manifest.json](manifest.json) from **Figma → Plugins → Development →
Import plugin from manifest…** in the Figma desktop app. The plugin supports Figma Design Mode and
applies annotations with the local Plugin API.

## Connect and review

1. Start the local backend.
2. Open **Backend settings** in the plugin and enter the backend URL and
   optional shared `AUTH_TOKEN`.
3. Choose **Connect Figma OAuth app** and complete the browser authorization.
   The plugin updates to **Ready** automatically after authorization. OAuth
   secrets and access tokens stay in the backend.
4. Inside **CritCheck**, use **New check** to choose a scope, select one or
   more checks, and run the review. Use the **Ask** subtab for questions; it has
   its own Whole page, Current selection, and Describe an area scope choices.
   Questions do not post findings to the file.
   **Anything to add?**, just above the **Run** button, accepts optional context, focus
   areas, or instructions that are sent with the selected checks.
   **Customise your check** is the sixth option under Check. Select it to
   reveal **What would you like to check?** and write your criteria. It can
   run alone or alongside up to two other focused checks. Findings are added
   as annotations to relevant layers and support Resolve, Reject, and Undo.
   Pre-handoff audit continues to select the four built-in checks.
5. Keep the plugin open, or reopen it after a completed review. It posts the
  staged annotations automatically in the current Figma design file.

Posting uses `node.annotations` and `labelMarkdown`. Human annotations are
preserved. A stable `finding_id` stored in the CritCheck annotation updates
the earlier matching annotation rather than creating a duplicate. If a finding
is anchored to an unsupported node type, the plugin climbs to a supported
containing node and reports the applied location.

Canceling or a failed review leaves the Figma file unchanged. Ask about this
file remains chat-only and read-only.

Choose the circled cross to the right of Resolve (**Reject** in its tooltip)
to keep that specific issue out of later
checks. Written feedback is kept as an optional reason. **Undo** in the rejected
list restores the finding and makes the issue eligible again.
Rejecting removes the active annotation. The plugin labels whether the
decision is saved in the Figma file for teammates or on
this device only. Every review sends rejected and resolved history from the
current file and page to the backend before it
starts, and both the backend and plugin filter matching findings before they
are posted. New findings carry a stable issue identity so rewording a comment
does not bypass the decision; another issue on the same layer remains eligible.
Older findings without that identity can still be rejected or resolved. They
get a `legacy-` identity, and later checks are asked to reuse it for a
reworded version of the same issue, so it is held back like any other.
Rejects and resolves clicked while another is saving wait their turn and run in
order.

The checkmark **Resolve** action records an issue you handled. Like a
rejection, later checks hold back the same issue on the same layer and check,
even when the layer looks unchanged; another issue on that layer remains
eligible. Restore the finding from the resolved list to make it eligible again.
Both history lists can put a finding back.
Usage events are off by default. When the backend operator sets `EVENTS_URL`,
`/health` reports it and the plugin sends per-finding events
(`finding_rated`, `finding_resolved`, `finding_rejected`, `finding_restored`,
`finding_rejection_undone`, `finding_copied`, `finding_copy_applied`) and
per-run events (`check_started`, `check_finished`, `question_finished`,
`findings_posted`, `question_asked`) through the backend's `/events` relay.
Run events record whether a question, custom check, PRD, or instructions were
given, never their text. See
[docs/security-and-privacy.md](../docs/security-and-privacy.md) for every
field. No endpoint or token ships in this plugin.
Copy suggestions use a copy icon. Hovering or focusing these actions shows
**Resolve**, **Reject**, or **Copy suggested text**. Resolve and Reject use matching normal and
hover colors.

**Delete all findings on this page** removes annotations only when
they carry a stable CritCheck ID. It preserves every human annotation and
all annotations created by other tools.

## Development

There is no bundle step. Figma loads `code.js` and `ui.html` directly.

The manifest ships without a plugin `id`. To publish a private or Community
plugin, create one in Figma to get your own id and add it locally. The manifest
allows network access only to `http://localhost:8787`; if you run the backend
elsewhere, replace both domain lists with that exact HTTPS origin.

```bash
node --check code.js
```
