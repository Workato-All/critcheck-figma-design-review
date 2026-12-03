#!/usr/bin/env node

import { readdir, readFile, stat } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "data"]);
// Rules that are true for any project. Organisation-specific rules (internal
// hostnames, channels, repositories) are NOT listed here, because this file
// ships with the public repo: they load from an optional denylist kept outside
// it. Set PUBLIC_CONTENT_DENYLIST to a JSON file of
// { "rules": [{ "label", "pattern", "flags"?, "except"?: [pattern, ...] }] },
// or place `.public-content-denylist.json` in the directory above this
// project. Without one, only the generic rules run.
const FORBIDDEN = [
  { label: "obsolete project folder name", re: /figma-critique[-]mcp/i },
  { label: "private corporate hostname", re: /https?:\/\/[^\s/]+\.(?:internal|corp)(?:[\s/:]|$)/i },
  { label: "absolute developer path", re: /\/Users\/[A-Za-z0-9._-]+\// },
  { label: "probable live Figma token", re: /\bfigd_(?!paste_your_token_here\b)[A-Za-z0-9_-]{12,}\b/ },
  { label: "probable Anthropic token", re: /\bsk-ant-[A-Za-z0-9_-]{12,}\b/ },
  { label: "probable GitHub token", re: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/ },
  { label: "probable Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/ },
  { label: "private key", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { label: "long hex string that looks like a secret", re: /\b[0-9a-f]{48,}\b/i },
];

async function loadDenylist() {
  const path = resolve(process.env.PUBLIC_CONTENT_DENYLIST ?? resolve(ROOT, "..", ".public-content-denylist.json"));
  let raw;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    if (process.env.PUBLIC_CONTENT_DENYLIST) {
      console.error(`Public-content check failed: PUBLIC_CONTENT_DENYLIST points at ${path}, which can't be read.`);
      process.exit(1);
    }
    return [];
  }
  return JSON.parse(raw).rules.map(({ label, pattern, flags, except = [] }) => {
    const re = new RegExp(pattern, flags);
    const removals = except.map((item) => new RegExp(item, "g"));
    return { label, test: (text) => re.test(removals.reduce((rest, drop) => rest.replace(drop, ""), text)) };
  });
}

async function filesUnder(directory) {
  const out = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) out.push(...(await filesUnder(path)));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

const denylist = await loadDenylist();
const rules = [...FORBIDDEN, ...denylist];
const problems = [];
for (const file of await filesUnder(ROOT)) {
  const rel = relative(ROOT, file);
  if ((await stat(file)).size > 2_000_000) continue;
  const text = await readFile(file, "utf8").catch(() => null);
  if (text === null) continue;
  for (const rule of rules) {
    if (rule.test ? rule.test(text) : rule.re.test(text)) problems.push(`${rel}: ${rule.label}`);
  }
  if (/(^|\/)\.env$/i.test(rel) || /\.env\.(?!example$)/i.test(rel)) {
    problems.push(`${rel}: secret environment file must not ship`);
  }
}

if (problems.length) {
  console.error("Public-content check failed:\n" + problems.map((item) => `- ${item}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    denylist.length
      ? `Public-content check passed (${rules.length} rules, including ${denylist.length} from the organisation denylist).`
      : `Public-content check passed (${rules.length} generic rules; no organisation denylist found).`,
  );
}
