# Conversational AI copy guidelines

AI products differ in their users, capabilities, and risks. Treat this as a lightweight baseline, not a universal voice spec. Teams may adapt the checklist below to their product, using approved writing guidance, a PRD, or other explicit requirements as evidence. For surrounding product UI, use `content-copy-guidelines.md`.

## Rule zero: lint AI surfaces loosely

- **Don't mechanically lint chat messages.** Mocked assistant and user messages may be generated at runtime; first person, conversational wording, and longer responses can be appropriate.
- **Flag only meaningful issues in message content:** clear inaccuracies, unsafe or misleading behavior, conflicts with documented guardrails, or a stated product requirement. If intent is unclear, ask rather than assert.
- **Apply normal copy rules to chat chrome** such as buttons, labels, inputs, menus, and tooltips.
- **Treat reasoning and thinking displays as traces, not user-facing voice.** Flag only clear safety or accuracy issues, or a specific product requirement.

## Quick checklist

- **One assistant, one name** per surface, when the product defines a name. *(Verify drift; ask if the intended name is unclear.)*
- **Use canonical scripts and response formatting** when the product defines them. *(Verify.)*
- **No conflicts with documented guardrails.** *(Verify; high severity for safety issues.)*
- **Preview → confirm → undo** for consequential agentic actions, where applicable. *(Ask if the flow is unclear.)*
- **Progress copy** reflects an in-progress state. *(Verify.)*
- **On completion, say what changed and what happens next.** *(Ask.)*
- **Don't imply confidence beyond the evidence; cite sources for claims** where the product supports sourcing. *(Ask.)*
- **Errors explain the issue and give a useful next step** in the product's tone. *(Verify/Ask.)*
- **Include required AI disclosures** on relevant surfaces. *(Verify against the product's requirements.)*

## Team-specific checks

Add, remove, or refine checks here to fit the product. Tie each product-specific check to an approved source, such as writing guidance, a PRD, or a requirement.

- [ ] Add a product-specific check and its source.
