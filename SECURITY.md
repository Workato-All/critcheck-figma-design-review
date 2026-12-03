# Security policy

## Supported versions

Only the latest `1.x` release is maintained. This table is updated for each supported release line.

| Version | Supported |
|---|---|
| latest `1.x` release | security fixes planned |
| older/pre-release snapshots | no |

## Report a vulnerability

Do not open a public issue. Report vulnerabilities privately through GitHub private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**.

Include:

- affected version/commit and deployment path;
- impact and prerequisites;
- minimal reproduction using synthetic data;
- whether tokens, private files, unintended comments, or deletion are involved; and
- suggested mitigation if known.

Never send real tokens or confidential Figma content. If exposure is ongoing, revoke affected credentials and stop the service first.

Target response after launch: acknowledge within two business days, provide an assessment/update within five business days, and coordinate disclosure based on risk and fix availability. These are goals, not an SLA.

Security-sensitive areas include URL/redirect handling, token leakage, tool/permission bypass, cross-file access, backend authentication, prompt injection through design text, comment posting/cleanup boundaries, dependency compromise, and release-pipeline integrity.
