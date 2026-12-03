# Contributing

Thank you for helping make CritCheck safer and more useful. External contributions should not be solicited or accepted until the contribution terms are in place.

## Before opening an issue

- Search existing issues and the roadmap.
- Remove tokens, private Figma URLs/file keys, screenshots, company standards, customer data, people names, and unpublished work.
- Reproduce with a synthetic or explicitly public file where possible.
- Report vulnerabilities privately according to [SECURITY.md](SECURITY.md).

## Contribution boundaries

- Generic, evidence-backed behavior belongs in the core skills/rubric.
- Company, product, or brand-specific rules belong in a team profile, not the generic rubric.
- New write/delete behavior must be off by default, narrow, previewable, and explicitly consented.
- New external data flows, telemetry, hosted services, tools, permissions, or dependencies require security/privacy review and documentation.
- Do not include copied proprietary guidance, private comment corpora, or third-party content without compatible permission and attribution.

## Development

Requirements: Node.js 22 or newer.

```bash
npm ci
npm ci --prefix backend
npm run verify
```

Live tests are opt-in and require a disposable Figma file/token:

```bash
npm run smoke        # read-only
npm run smoke:stage  # also checks annotation staging (still read-only)
```

## Pull requests

Keep changes focused. In the description include:

- problem and user impact;
- behavior before/after;
- tests and manual evidence;
- write/data-flow/permission changes;
- public-source or profile provenance;
- limitations or follow-up work; and
- screenshots only when synthetic/public.

For review-method changes, include positive and negative eval cases. A single anecdote is not enough to promote a heuristic to a mandatory rule.

By contributing, you represent that you have the right to submit the material and agree to the contribution terms adopted by the project once they are published. Maintainers may ask you to re-submit after those terms are finalized.
