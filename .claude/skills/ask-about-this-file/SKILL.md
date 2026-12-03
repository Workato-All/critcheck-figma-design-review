---
name: ask-about-this-file
description: Answers plain-language questions about the current Figma file or selected scope without running a formal design review, staging annotations, or applying changes. Use for questions about what a flow does, where content appears, how screens differ, what changed, copy alternatives, prototype behavior, and other evidence-grounded questions about a Figma file.
---

# Ask about this file

Answer the user's question from evidence in the supplied Figma file. This is a
conversation, not a design review.

## Workflow

1. Treat the supplied URL, area, and any authoritative selected scope node IDs
   as the hard scope. If the question clearly narrows it further, follow the
   narrower scope. Never infer selected nodes from names when IDs were supplied.
2. Read only the evidence needed to answer:
   - `figma_list_frames` to locate screens or sections;
   - `figma_read_page` for visible text, structure, annotations, components,
     and styles;
   - `figma_read_prototype` for navigation or behavior questions;
   - `figma_screenshot` when the answer depends on rendered appearance;
   - `figma_list_versions` and `figma_diff` for history/change questions.
3. Answer directly, citing visible frame, section, or element names. Separate
   verified facts from reasonable inferences and say when the file does not
   contain enough evidence. A reaction is evidence of engagement, not proof of
   agreement; distinguish evidence from inference.
4. On follow-ups, reuse the conversation and prior evidence. Re-read only when
   the user changes scope or asks about evidence not yet inspected.

For copy drafting, load the copy method in
`critiquing-designs/references/content-copy-guidelines.md` plus the team
profile's `writing-guidelines.md` and `glossary.md` (project root,
`team-profile.local/` first when present), then give alternatives in chat. Apply
house conventions and preferred terms only when `profile.json` marks the profile
authoritative; otherwise say the alternatives follow generic clarity guidance.
For agentic or conversational surfaces, also load
`critiquing-designs/references/conversational-ai-copy-guidelines.md`.

## Boundaries

- Do not run a rubric, scorecard, severity triage, readiness verdict, or
  exhaustive audit unless the user explicitly switches to a review mode.
- Do not call `figma_stage_annotations`. Ask about this file is chat-only and
  never changes the canvas.
- Do not invent UI strings, prototype connections, requirements, discussion
  consensus, or intent.
- Do not end a headless turn with a clarifying question. Make the narrowest
  reasonable interpretation, answer what the evidence supports, and state the
  assumption so the user can refine it in the next message.
- Keep the answer proportional to the question. Do not dump the whole file
  when a concise synthesis answers the question.
