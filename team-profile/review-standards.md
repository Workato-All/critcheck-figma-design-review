# Review standards

Answer these questions with your team, then replace them with agreed decisions.
For each decision, record its scope, exceptions, owner, and source. The shared
review skills already define the generic evidence and severity rules.

## Product context and priorities

- Who uses the product, and which tasks must they be able to complete?
- Which mistakes or unclear decisions have the greatest user or business impact?
- What must be resolved before handoff, and what can be a documented follow-up?

## Component and pattern references

- Which existing flows or patterns should reviewers use as references, and
  where can they find the approved designs?
- Where does the team deliberately allow different behavior across products,
  platforms, or releases?

## Platform-owned states

- Which loading, error, empty, permission, or recovery behaviors are provided
  by the platform and do not need to be drawn in every feature design?
- Which feature-specific states must still be designed? What evidence tells
  reviewers the difference?

## Spacing scale

- Is there an approved spacing reference needed for consistency decisions?
  Link it and state its scope rather than inventing values. Design-system
  conformance audits remain outside CritCheck's scope.

Utility libraries used only for canvas annotations belong in the
`EXCLUDED_LIBRARIES` environment setting, not in these review standards.
