#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

const packArgs = ["pack", "--dry-run", "--json", "--cache", join(tmpdir(), "design-check-npm-cache")];
// Run npm's own script with this Node when available: spawning "npm" directly fails on Windows.
const npmCli = process.env.npm_execpath;
const result = npmCli && /\.c?js$/.test(npmCli)
  ? spawnSync(process.execPath, [npmCli, ...packArgs], { cwd: root, encoding: "utf8" })
  : spawnSync("npm", packArgs, { cwd: root, encoding: "utf8", shell: process.platform === "win32" });

if (result.status !== 0) {
  console.error(result.stderr || result.stdout);
  process.exit(result.status ?? 1);
}

const report = JSON.parse(result.stdout)[0];
const paths = new Set(report.files.map((file) => file.path));
const required = [
  "README.md",
  "SETUP.md",
  "NOTICE",
  "SECURITY.md",
  "docs/security-and-privacy.md",
  ".env.example",
  ".mcp.json",
  "team-profile/profile.json",
  ".claude/skills/critiquing-designs/SKILL.md",
  "dist/index.js",
];
const missing = required.filter((path) => !paths.has(path));
const forbidden = [...paths].filter(
  (path) => /(^|\/)\.env$/.test(path) || /\.test\.js$/.test(path) || path.startsWith("data/"),
);

if (missing.length || forbidden.length) {
  if (missing.length) console.error("Missing package files:\n" + missing.map((x) => `- ${x}`).join("\n"));
  if (forbidden.length) console.error("Forbidden package files:\n" + forbidden.map((x) => `- ${x}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Package content check passed (${paths.size} files, ${report.unpackedSize} bytes).`);
}
