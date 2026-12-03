#!/usr/bin/env node

import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const packageJson = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const files = [
  "README.md",
  "SETUP.md",
  "SECURITY.md",
  "CODE_OF_CONDUCT.md",
  ".github/ISSUE_TEMPLATE/config.yml",
  "CHANGELOG.md",
];
const text = (await Promise.all(files.map((file) => readFile(resolve(root, file), "utf8")))).join("\n");
const blockers = [];

if (packageJson.license === "UNLICENSED") blockers.push("approved open-source license is not set in package.json");
try { await access(resolve(root, "LICENSE")); }
catch { blockers.push("LICENSE file is missing"); }
if (/YOUR-ORG/.test(text)) blockers.push("YOUR-ORG GitHub placeholders remain");
if (/SECURITY-CONTACT-TBD/.test(text)) blockers.push("security/conduct contact placeholder remains");
if (/^## \[[^\]]+\] - (?:unreleased|.*\(planned\))/m.test(text)) blockers.push("changelog release date has not been finalized");
const dependencyReview = await readFile(resolve(root, "docs/dependency-review.md"), "utf8");
if (/Status:\s*\*\*pending/i.test(dependencyReview)) {
  blockers.push("dependency/Claude Agent SDK legal and redistribution review is pending");
}
if (!packageJson.private) blockers.push("npm safety flag private:true was removed; npm is deferred for this release");

if (blockers.length) {
  console.error("Release is intentionally blocked:\n" + blockers.map((blocker) => `- ${blocker}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log("Release-readiness placeholders are cleared. Complete the human checklist before publishing.");
}
