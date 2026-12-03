# Limitations

## What the model cannot observe reliably

- Live prototype behavior, timing, focus order, keyboard interaction, animation, network behavior, and conditional logic are not proven by a static REST document/screenshot.
- Requirements not supplied to the review cannot be inferred authoritatively.
- User needs and usability cannot be replaced by research or testing.
- A component name, annotation, or visible copy may be stale or misleading.
- Contrast is heuristic when backgrounds involve images, gradients, overlays, sibling plates, blend modes, or unsupported paints. Low-confidence results should be suppressed or verified separately.
- Variable/token names can be unresolved when the token/account lacks Variables API access.
- Figma version history may not retain the desired baseline; a diff can fetch large files twice.

## Scale and performance

Whole-page reads may require a whole-file API response even though the emitted payload is capped. A Whole page check splits the page into batches of about 10 frames (a section with more than 10 frames is read on its own and split at its child frames if needed) and reads one batch at a time, so page size is not limited by the tools. It does not change cost: the run budget still decides how much of a very large page is reviewed, and a page can end with later batches unreviewed. Screenshots default to 10 images and accept up to 40 per call, at scale 4 or below. Downloads run four at a time and are capped at 20 MiB per image, 64 MiB for the batch, three redirects, and 30 seconds per image. A review can still take many minutes and incur model/API cost.

## Judgment

- Severity and recommendations are probabilistic.
- A team profile can encode outdated, conflicting, or biased practice.
- Repeated comments do not prove a correct rule.
- Design quality includes strategic, cultural, technical, and organizational context absent from a Figma file.
- “No findings” means no supported finding under the chosen scope/rubric, not that the design is correct.

## Annotations

Annotations are added by the plugin, under the designer's Figma session, after a check they started finishes. Everyone with file access can see them. A finding on an unsupported node type is moved to the nearest annotatable container, which can be a less precise place for it. Deleting CritCheck annotations removes only those with a CritCheck ID, but it is still a change to a shared file.

Rejecting or resolving a finding holds back the same issue on the same layer in later checks, even if the layer changes. Restore the finding from the history lists to make it eligible again.

## Platform/support boundary

The supported claim is macOS or Windows + Node 22 + the Figma desktop app + a backend on the same machine. Linux, remote or shared hosting, multi-user operation, npm distribution, and Figma Community distribution are not supported launch claims. The maintainer export scripts (`scripts/export-public.mjs`) need `sh` and `tar` and are not supported on Windows.

## Provider and API changes

Figma scopes, endpoints, rate limits, response shapes, and plans may change. Claude Code/Agent SDK skill or permission behavior may also change. Treat upgrades as behavior changes: review release notes, run the full test/eval suite, and revalidate permissions before rollout.
