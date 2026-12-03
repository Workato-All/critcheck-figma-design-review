import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { authorizeFileTool, claudeSessionDir } from "./file-access.mjs";
import { authorizeHeadlessTool } from "./agent-config.mjs";

const SESSION = "11111111-2222-3333-4444-555555555555";

/** A repo shaped like the real one, with secrets a hostile design might name. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "design-check-access-"));
  const skills = join(root, ".claude", "skills", "copy-check");
  mkdirSync(join(skills, "references"), { recursive: true });
  mkdirSync(join(root, "team-profile"), { recursive: true });
  mkdirSync(join(root, "backend"), { recursive: true });
  writeFileSync(join(skills, "SKILL.md"), "skill");
  writeFileSync(join(skills, "references", "rules.md"), "rules");
  writeFileSync(join(root, "team-profile", "glossary.md"), "terms");
  writeFileSync(join(root, ".env"), "ANTHROPIC_API_KEY=decoy");
  writeFileSync(join(root, "backend", ".figma-oauth-tokens.json"), "{}");
  writeFileSync(join(root, "package.json"), "{}");
  symlinkSync(join(root, ".env"), join(skills, "innocent.md"));
  const config = mkdtempSync(join(tmpdir(), "design-check-claude-"));
  const env = { CLAUDE_CONFIG_DIR: config };
  const session = claudeSessionDir(root, SESSION, env);
  mkdirSync(join(session, "tool-results"), { recursive: true });
  writeFileSync(join(session, "tool-results", "big.txt"), "inventory");
  return { root, skills, session, env, config };
}

const read = (access, file_path) => authorizeFileTool("Read", { file_path }, access);

test("a review can read its skills, the team profile and its own saved tool results", () => {
  const { root, session } = fixture();
  const access = { repoRoot: root, sessionDir: session };
  for (const path of [
    ".claude/skills/copy-check/SKILL.md",
    join(root, ".claude/skills/copy-check/references/rules.md"),
    "team-profile/glossary.md",
    join(session, "tool-results", "big.txt"),
  ]) {
    assert.equal(read(access, path).behavior, "allow", path);
  }
});

test("secrets and everything else in the repo are refused", () => {
  const { root, session } = fixture();
  const access = { repoRoot: root, sessionDir: session };
  for (const path of [
    ".env",
    join(root, ".env"),
    "backend/.figma-oauth-tokens.json",
    "package.json",
    ".claude/skills/../../.env",
    "../../../etc/hosts",
    "/etc/hosts",
    "~/.ssh/id_rsa",
    join(homedir(), ".aws", "credentials"),
  ]) {
    const decision = read(access, path);
    assert.equal(decision.behavior, "deny", path);
    assert.match(decision.message, /can only read the review skills/);
  }
});

test("a symlink inside the skills folder cannot lead out of it", () => {
  const { root } = fixture();
  assert.equal(read({ repoRoot: root }, ".claude/skills/copy-check/innocent.md").behavior, "deny");
});

test("saved tool results are readable only for the live session", () => {
  const { root, session, env, config } = fixture();
  const file = join(session, "tool-results", "big.txt");
  assert.equal(read({ repoRoot: root }, file).behavior, "deny", "no session known yet");
  assert.equal(read({ repoRoot: root, sessionDir: () => null }, file).behavior, "deny");
  assert.equal(read({ repoRoot: root, sessionDir: () => session }, file).behavior, "allow");
  const other = claudeSessionDir(root, "99999999-8888-7777-6666-555555555555", env);
  mkdirSync(join(other, "tool-results"), { recursive: true });
  writeFileSync(join(other, "tool-results", "x.txt"), "another run");
  assert.equal(read({ repoRoot: root, sessionDir: () => session }, join(other, "tool-results", "x.txt")).behavior, "deny");
  assert.equal(read({ repoRoot: root, sessionDir: () => session }, join(config, "projects")).behavior, "deny");
  assert.equal(claudeSessionDir(root, "../escape", env), null);
});

test("Glob and Grep default to the skills folder and cannot be pointed elsewhere", () => {
  const { root, skills } = fixture();
  const access = { repoRoot: root };
  const bare = authorizeFileTool("Glob", { pattern: "**/*.md" }, access);
  assert.equal(bare.behavior, "allow");
  assert.match(bare.updatedInput.path, /\.claude[\\/]skills$/);
  assert.equal(authorizeFileTool("Grep", { pattern: "TODO" }, access).updatedInput.path.endsWith("skills"), true);

  assert.equal(authorizeFileTool("Grep", { pattern: "x", path: skills }, access).behavior, "allow");
  assert.equal(authorizeFileTool("Grep", { pattern: "KEY", path: root }, access).behavior, "deny", "repo root");
  assert.equal(authorizeFileTool("Grep", { pattern: "KEY", path: join(root, ".env") }, access).behavior, "deny");
  assert.equal(authorizeFileTool("Glob", { pattern: "/etc/*" }, access).behavior, "deny");
  assert.equal(authorizeFileTool("Glob", { pattern: "~/.ssh/*" }, access).behavior, "deny");
  assert.equal(authorizeFileTool("Glob", { pattern: "../**/.env", path: skills }, access).behavior, "deny");
  assert.equal(authorizeFileTool("Grep", { pattern: "x", path: skills, glob: "../../.env" }, access).behavior, "deny");
  assert.equal(authorizeFileTool("Glob", { pattern: `${skills}/**/*.md` }, access).behavior, "allow");
});

test("the permission callback applies it, and other tools are unchanged", async () => {
  const { root } = fixture();
  const fileAccess = { repoRoot: root };
  assert.equal((await authorizeHeadlessTool("Read", { file_path: ".env" }, { fileAccess })).behavior, "deny");
  assert.equal(
    (await authorizeHeadlessTool("Read", { file_path: ".claude/skills/copy-check/SKILL.md" }, { fileAccess })).behavior,
    "allow",
  );
  assert.equal((await authorizeHeadlessTool("Skill", { skill: "copy-check" }, { fileAccess })).behavior, "allow");
  assert.equal((await authorizeHeadlessTool("Bash", { command: "cat .env" }, { fileAccess })).behavior, "deny");
});
