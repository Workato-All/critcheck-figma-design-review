#!/usr/bin/env node

import { readdir, readFile, stat } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../.claude/skills", import.meta.url)));
const dirs = (await readdir(root)).sort();
const problems = [];

for (const directory of dirs) {
  const skillPath = resolve(root, directory, "SKILL.md");
  if (!(await stat(skillPath).catch(() => null))?.isFile()) {
    problems.push(`${directory}: missing SKILL.md`);
    continue;
  }
  const text = (await readFile(skillPath, "utf8")).replace(/\r\n/g, "\n");
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    problems.push(`${directory}: missing YAML frontmatter`);
    continue;
  }
  const fields = Object.fromEntries(
    match[1].split("\n").filter(Boolean).map((line) => {
      const colon = line.indexOf(":");
      return colon < 1 ? [line, ""] : [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
    }),
  );
  const unknown = Object.keys(fields).filter((key) => !["name", "description"].includes(key));
  if (unknown.length) problems.push(`${directory}: unsupported frontmatter fields ${unknown.join(", ")}`);
  if (fields.name !== basename(directory)) problems.push(`${directory}: name must match directory`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fields.name ?? "")) {
    problems.push(`${directory}: name must be lowercase kebab-case`);
  }
  if (!fields.description || fields.description.length < 40 || fields.description.length > 1_024) {
    problems.push(`${directory}: description must be 40–1024 characters`);
  }
  if (/[<>]/.test(fields.description ?? "")) problems.push(`${directory}: description cannot contain angle brackets`);
  // The review kernel is long by design; keep detail that is only sometimes
  // needed in references/ so this ceiling stays a real backstop.
  if (text.length > 80_000) problems.push(`${directory}: SKILL.md is too large; move detail into references`);
}

if (problems.length) {
  console.error("Skill validation failed:\n" + problems.map((problem) => `- ${problem}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Skill validation passed (${dirs.length} skills).`);
}
