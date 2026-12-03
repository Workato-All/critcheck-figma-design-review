# Dependency and license review

Status: **Claude Agent SDK legal and redistribution review complete**. CritCheck's own code is released under the MIT License (see `LICENSE`). Engineering checks last updated for `v1.0.0` on 2 December 2026. This document is an inventory of dependency licenses and of how CritCheck uses the Claude Agent SDK. It is not legal advice.

Run:

```bash
npm run licenses:report
npm audit --omit=dev
npm --prefix backend audit --omit=dev
```

## Core MCP tree

The root lockfile currently contains 97 installed/locked package entries. Their declared license families are Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, and MIT. Run `npm run licenses:report` for the full names, versions, and licenses.

## Backend tree

The backend is required: every check runs through it. Its lockfile currently contains 142 entries including optional platform binaries. Most declare BSD, ISC, MIT, or Unlicense. These entries require special review:

- `@anthropic-ai/claude-agent-sdk@0.3.296` declares `SEE LICENSE IN README.md`.
- Its platform binary packages declare `SEE LICENSE IN LICENSE.md`.
- The installed license text says use is subject to Anthropic legal agreements and all rights are reserved.

How CritCheck uses the SDK:

- The repository declares the npm dependency only. No Anthropic code is copied into it. The SDK and its platform binaries are proprietary to Anthropic (or the applicable rights holder). Each user must separately obtain them from npm and agree to [Anthropic's own legal terms](https://code.claude.com/docs/en/legal-and-compliance).
- Each deployment supplies its own Anthropic API key and pays Anthropic directly. CritCheck is not a hosted service: the maintainers do not run it for outside users or pay for their usage.
- CritCheck does not modify the SDK or its native binary.
- No prebuilt container image is published, because it would bundle the SDK and its native binary. The `Dockerfile` is for people who build their own image under Anthropic's terms.

Do not describe the backend as fully open source merely because its wrapper code is in the repository: the SDK is governed by Anthropic's terms, not the MIT License.

## Security status

The root dependency is on `zod` 4.6.7 (addressing GHSA-mrhx-c7xc-m3w5), with `hono` 4.13.22 and `@hono/node-server` 2.1.11 in both lockfiles. `cross-spawn` is 7.1.2 (addressing GHSA-ghv9-86vm-4v8m). The existing MCP contract and schema integration tests pass against Zod 4.

On 2 December 2026, fresh `npm audit --package-lock-only --json` and the same command with `--omit=dev` reported **0 known findings in each root**. These are registry audit results for the lockfiles, not a claim that every dependency or runtime path is free of vulnerabilities.

These results are time-specific. Re-run both audits immediately before each release and review advisories manually; a clean automated result is not proof of safety.

## Release action

Before each release, re-run `npm run licenses:report` and both audits, and review advisories manually. Public source does not contain the installed SDK; users install it separately under its terms. Do not publish a prebuilt Docker image, which would bundle the SDK, without separate approval.
