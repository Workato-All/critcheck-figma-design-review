# Release checklist

Copy this checklist into the release issue and attach owners and evidence.

## Authorization

- [ ] Written organizational approval to publish the code and any article
- [ ] Approved repository/package/plugin name
- [ ] Copyright and contributor provenance reviewed
- [ ] Approved `LICENSE` added; `package.json` updated from `UNLICENSED`
- [ ] `NOTICE` and dependency attributions approved
- [ ] Brand/article/attribution language approved

## Private-content and security gate

- [ ] `npm run verify` passes on clean clone/archive
- [ ] Independent secret scan passes across full Git history
- [ ] Manual search for names, emails, hosts, issue IDs, tokens, internal rules, screenshots, absolute paths
- [ ] Dependency vulnerability and license reports reviewed
- [ ] Claude Agent SDK terms and Docker/native-binary redistribution approved, or optional path removed
- [ ] Threat model/security review approved
- [ ] Private vulnerability-reporting route tested
- [ ] OAuth scopes, data flow, usage-event fields, retention, and incident docs verified
- [ ] Container scan/build completed if Docker is included

## Product and quality gate

- [ ] Clean install completed by at least three independent pilots
- [ ] Read and stage live smoke passes on small, large, and sectioned files
- [ ] Stage → apply → re-run update (no duplicates) → reject/resolve → restore → delete CritCheck annotations passes on a disposable file
- [ ] Malformed URL, expired/refreshed OAuth token, 403, 429/5xx, timeout, cancel, and backend restart tested
- [ ] Evaluation baseline passes; results and known misses reviewed by two designers
- [ ] Plugin keyboard access and screen-reader labels checked
- [ ] Usage events confirmed off with `EVENTS_URL` unset (no `/events` calls)
- [ ] No unsupported platform or performance claims

## Repository readiness

- [ ] Clean public repository created without accidental internal history
- [ ] Branch protection, required CI, reviewers/CODEOWNERS, tag permissions configured
- [ ] README URLs/contact placeholders replaced
- [ ] Issue forms, PR template, Code of Conduct, Contributing, Security, Support, Changelog, Roadmap complete
- [ ] Dependabot configured
- [ ] Package remains private; `npm pack --dry-run` contents approved
- [ ] Version agrees across package, server, backend, plugin build, changelog, tag, and release notes
- [ ] Release archive/checksums generated and inspected

## Communications

- [ ] Article technically and legally reviewed
- [ ] All examples/screenshots synthetic or approved; alt text present
- [ ] Article links to tagged release, limitations, security/privacy, and contribution guide
- [ ] FAQ, correction policy, launch copy, response bank ready
- [ ] Launch-day maintainer and security coverage confirmed
- [ ] Rollback/hotfix decision maker and steps confirmed

## Final go/no-go

- [ ] Release commit frozen and identified by SHA
- [ ] No unresolved red item in the launch scorecard
- [ ] Accepted yellow risks have owner, approver, rationale, and due date
- [ ] Accountable owners record GO

## After publication

- [ ] Verify public CI/download/links from logged-out session
- [ ] Re-run five-minute install from public release
- [ ] Monitor first four hours
- [ ] 72-hour incident/adoption review
- [ ] One-week keep/patch/pause/expand decision
