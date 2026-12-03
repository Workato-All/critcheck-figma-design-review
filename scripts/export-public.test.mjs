import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { exportPublic, assertPublicPath, snapshotFiles } from "./export-public.mjs";
import { scanPublicExport } from "./scan-public-export.mjs";

// The maintainer export tools shell out to sh, tar and a Unix scanner stub.
const skipOnWindows = process.platform === "win32" ? "Unix-only maintainer tooling (needs sh and tar)" : false;

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), "critcheck-export-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const repo = join(base, "source"), project = join(repo, "public");
  await mkdir(join(project, "backend"), { recursive: true });
  const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { env: gitEnv, stdio: "pipe" }).toString().trim();
  git("init", "--template=");
  await writeFile(join(repo, "private.txt"), "synthetic private content must stay outside the export");
  await writeFile(join(project, "README.md"), "Public starter\n");
  await writeFile(join(project, ".env.example"), "# No credential values\nEXAMPLE_KEY=\n");
  for (const directory of [project, join(project, "backend")]) {
    await writeFile(join(directory, "package.json"), '{"name":"synthetic-export-test","version":"1.0.0","private":true}\n');
    await writeFile(join(directory, "package-lock.json"), '{"lockfileVersion":3,"packages":{"":{"name":"synthetic-export-test","version":"1.0.0"}}}\n');
  }
  const commit = () => { git("add", "."); git("-c", "user.name=Export test", "-c", "user.email=export@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "Synthetic export fixture"); return git("rev-parse", "HEAD"); };
  return { base, repo, project, git, gitEnv, commit, ref: commit() };
}

test("export copies only the frozen public tree, without parent history or private files", async (t) => {
  const f = await fixture(t), destination = join(f.base, "candidate");
  const result = await exportPublic({ projectRoot: f.project, ref: f.ref, destination });
  assert.equal(result.commit, f.ref);
  assert.equal(await readFile(join(destination, "README.md"), "utf8"), "Public starter\n");
  const files = await snapshotFiles(destination);
  assert.ok(!files.some(({ path }) => /\.git|private\.txt/.test(path)));
  assert.ok(files.some(({ path }) => path === ".env.example"));
  const manifest = JSON.parse(await readFile(join(result.evidence, "export-manifest.json"), "utf8"));
  assert.deepEqual(manifest.files, files);
  await assert.rejects(exportPublic({ projectRoot: f.project, ref: f.ref, destination }), /must not already exist/);
});

test("dirty trees, secret filenames, symlinks and destinations inside the source are refused", async (t) => {
  const f = await fixture(t);
  await assert.rejects(exportPublic({ projectRoot: f.project, ref: f.ref, destination: join(f.repo, "candidate") }), /outside the source/);
  await writeFile(join(f.project, "uncommitted.md"), "Not frozen");
  await assert.rejects(exportPublic({ projectRoot: f.project, ref: f.ref, destination: join(f.base, "dirty") }), /frozen clean tree/);
  await rm(join(f.project, "uncommitted.md"));
  await writeFile(join(f.project, ".env"), "SYNTHETIC_ONLY=not-a-credential\n");
  const secretRef = f.commit();
  await assert.rejects(exportPublic({ projectRoot: f.project, ref: secretRef, destination: join(f.base, "secret") }), /secret-bearing filename/);
  await rm(join(f.project, ".env"));
  await symlink(join(f.repo, "private.txt"), join(f.project, "link.txt"));
  const linkRef = f.commit();
  await assert.rejects(exportPublic({ projectRoot: f.project, ref: linkRef, destination: join(f.base, "link") }), /symlinks/);
  for (const path of [".git/config", "nested/.GIT/config", "../outside", "node_modules/a.js", "data/private.json", "nested/credential.key", "a\\b", "a\nb"]) {
    assert.throws(() => assertPublicPath(path));
  }
});

async function scanner(f, findings) {
  const executable = join(f.base, "fake-gitleaks"), config = join(f.base, "reviewed.toml");
  await writeFile(config, 'title = "Synthetic scanner config"\n');
  await writeFile(executable, `#!/usr/bin/env node\nimport fs from "node:fs";\nif(process.argv.includes("version")){console.log("8.30.1");process.exit(0)}\nconst report=process.argv.find(x=>x.startsWith("--report-path=")).slice(14);\nfs.writeFileSync(report,${JSON.stringify(JSON.stringify(findings))});process.exit(${findings.length ? 1 : 0});\n`);
  // No package.json applies to this standalone fixture; use an .mjs executable.
  const mjs = executable + ".mjs";
  await writeFile(mjs, await readFile(executable)); await chmod(mjs, 0o700);
  return { gitleaks: mjs, config };
}

test("rescan refuses changed snapshots and keeps only sanitized finding locations", { skip: skipOnWindows }, async (t) => {
  const f = await fixture(t), destination = join(f.base, "candidate");
  await exportPublic({ projectRoot: f.project, ref: f.ref, destination });
  const tools = await scanner(f, [{ RuleID: "synthetic-rule", File: "README.md", StartLine: 1, Secret: "SYNTHETIC_SECRET_MARKER", Match: "SYNTHETIC_SECRET_MARKER" }]);
  let checks = 0;
  await assert.rejects(scanPublicExport({ directory: destination, ...tools, denylist: false, runChecks: () => { checks++; return { status: 0 }; } }), /reported matches/);
  assert.equal(checks, 0);
  const saved = await readFile(destination + ".evidence/gitleaks-locations.json", "utf8");
  assert.ok(!saved.includes("SYNTHETIC_SECRET_MARKER"));
  assert.equal(JSON.parse(saved)[0].RuleID, "synthetic-rule");
  await writeFile(join(destination, "README.md"), "Changed after export");
  await assert.rejects(scanPublicExport({ directory: destination, ...tools, denylist: false }), /differ from the recorded/);
});

test("successful rescans check a disposable copy and leave the source export unchanged", { skip: skipOnWindows }, async (t) => {
  const f = await fixture(t), destination = join(f.base, "candidate");
  await exportPublic({ projectRoot: f.project, ref: f.ref, destination });
  const before = await snapshotFiles(destination), commands = [];
  const result = await scanPublicExport({ directory: destination, ...await scanner(f, []), denylist: false, runChecks: (cwd, args) => {
    assert.notEqual(cwd, destination);
    commands.push(args.join(" "));
    if (args[1] === "check:public") return { status: 0, stdout: "Public-content check passed (9 generic rules; no organisation denylist found).\n" };
    if (args[1] === "verify") return { status: 0, stdout: "ℹ tests 3\nℹ pass 3\nℹ tests 2\n" };
    return { status: 0 };
  } });
  assert.equal(result.findings, 0);
  assert.deepEqual(result.projectChecks.find((check) => check.command.includes("verify")).tests, [3, 2]);
  // The scanner writes its report with default permissions; the rescan keeps it private.
  assert.equal((await stat(destination + ".evidence/gitleaks-locations.json")).mode & 0o777, 0o600);
  assert.deepEqual(commands, ["ci --ignore-scripts --no-audit --no-fund", "ci --ignore-scripts --no-audit --no-fund", "run check:public", "run verify", "audit --omit=dev --audit-level=high", "audit --omit=dev --audit-level=high"]);
  assert.deepEqual(await snapshotFiles(destination), before);
  assert.ok(!(await readdir(destination + ".evidence")).some(name => name.startsWith("validation-")));
});

test("the export cannot supply its own scanner config or leave an invalid raw report", { skip: skipOnWindows }, async (t) => {
  const f = await fixture(t), destination = join(f.base, "candidate");
  await exportPublic({ projectRoot: f.project, ref: f.ref, destination });
  const tools = await scanner(f, { Secret: "example" });
  await assert.rejects(scanPublicExport({ directory: destination, ...tools, denylist: false, config: join(destination, "README.md") }), /outside the export/);
  await assert.rejects(scanPublicExport({ directory: destination, ...tools, denylist: false }), /report was invalid/);
  assert.deepEqual(JSON.parse(await readFile(destination + ".evidence/gitleaks-locations.json", "utf8")), { error: "invalid scanner report" });
});

test("export leaves out export-ignore paths exactly like git archive and refuses export-subst", { skip: skipOnWindows }, async (t) => {
  const f = await fixture(t);
  for (const directory of ["drafts", "notes", "docs"]) await mkdir(join(f.project, directory), { recursive: true });
  // A file glob at any depth, a bare directory name and a directory-only pattern.
  await writeFile(join(f.project, ".gitattributes"), "PLAN-*.md export-ignore\ndrafts export-ignore\nnotes/ export-ignore\n");
  for (const path of ["PLAN-launch.md", "docs/PLAN-nested.md", "drafts/idea.md", "notes/todo.md", "docs/guide.md"]) {
    await writeFile(join(f.project, path), `synthetic ${path}\n`);
  }
  const ref = f.commit(), destination = join(f.base, "candidate");
  const result = await exportPublic({ projectRoot: f.project, ref, destination });
  assert.equal(result.excludedByExportIgnore, 4);
  const manifest = JSON.parse(await readFile(join(result.evidence, "export-manifest.json"), "utf8"));
  assert.deepEqual(manifest.excludedByExportIgnore, ["PLAN-launch.md", "docs/PLAN-nested.md", "drafts/idea.md", "notes/todo.md"]);
  // Independent reference: git archive of the same commit and folder must hold the same bytes.
  const archived = join(f.base, "archived");
  await mkdir(archived);
  execFileSync("sh", ["-c", 'git -C "$1" archive --format=tar "$2" public | tar -x -C "$3"', "sh", f.repo, ref, archived], { env: f.gitEnv });
  assert.deepEqual(await snapshotFiles(join(archived, "public")), await snapshotFiles(destination));
  assert.ok((await snapshotFiles(destination)).some(({ path }) => path === "docs/guide.md"));
  await writeFile(join(f.project, ".gitattributes"), "VERSION export-subst\n");
  await writeFile(join(f.project, "VERSION"), "$Format:%H$\n");
  const substRef = f.commit();
  await assert.rejects(exportPublic({ projectRoot: f.project, ref: substRef, destination: join(f.base, "subst") }), /export-subst/);
});

test("rescan never drops the organisation denylist silently outside the repository", { skip: skipOnWindows }, async (t) => {
  const f = await fixture(t);
  // Ship the real public-content checker so the disposable copy behaves exactly as an export does.
  await mkdir(join(f.project, "scripts"));
  await writeFile(join(f.project, "scripts", "check-public-content.mjs"), await readFile(new URL("./check-public-content.mjs", import.meta.url)));
  const ref = f.commit(), destination = join(f.base, "candidate");
  await exportPublic({ projectRoot: f.project, ref, destination });
  const denylist = join(f.base, "private-denylist.json");
  await writeFile(denylist, JSON.stringify({ rules: [
    { label: "synthetic private host", pattern: "synthetic-private-host\\.example" },
    { label: "synthetic private channel", pattern: "#synthetic-private-channel" },
  ] }));
  const tools = await scanner(f, []);
  const realCheck = (dropDenylist = false) => (cwd, args, env) => {
    if (args[1] !== "check:public") return { status: 0, stdout: "" };
    const childEnv = { ...env };
    if (dropDenylist) delete childEnv.PUBLIC_CONTENT_DENYLIST;
    return spawnSync(process.execPath, ["scripts/check-public-content.mjs"], { cwd, env: childEnv, encoding: "utf8" });
  };
  await assert.rejects(scanPublicExport({ directory: destination, ...tools, runChecks: realCheck() }), /Choose the public-content rules/);
  await assert.rejects(scanPublicExport({ directory: destination, ...tools, denylist: join(destination, "README.md"), runChecks: realCheck() }), /outside the export/);
  let seen;
  const result = await scanPublicExport({ directory: destination, ...tools, denylist, runChecks: (cwd, args, env) => {
    if (args[1] === "check:public") seen = env.PUBLIC_CONTENT_DENYLIST;
    return realCheck()(cwd, args, env);
  } });
  assert.equal(seen, await realpath(denylist));
  assert.equal(result.publicContentRules.mode, "organisation denylist");
  assert.equal(result.publicContentRules.rules, 2);
  // Without the variable the real checker finds no denylist beside the disposable copy and passes
  // on generic rules alone: the earlier behaviour. The rescan now refuses that result.
  await assert.rejects(scanPublicExport({ directory: destination, ...tools, denylist, runChecks: realCheck(true) }), /did not apply/);
  // An explicit generic-only run ignores an inherited variable instead of applying it unrecorded.
  const inherited = process.env.PUBLIC_CONTENT_DENYLIST;
  process.env.PUBLIC_CONTENT_DENYLIST = denylist;
  try {
    const generic = await scanPublicExport({ directory: destination, ...tools, denylist: false, runChecks: realCheck() });
    assert.equal(generic.publicContentRules.mode, "generic rules only (explicitly requested)");
  } finally {
    if (inherited === undefined) delete process.env.PUBLIC_CONTENT_DENYLIST;
    else process.env.PUBLIC_CONTENT_DENYLIST = inherited;
  }
});
