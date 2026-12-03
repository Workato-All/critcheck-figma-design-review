#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const inside = (root, path) => { const rel = relative(root, path); return !rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`)); };
const git = (root, args) => execFileSync("git", ["-C", root, ...args], { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" }, stdio: ["ignore", "pipe", "pipe"] });

export function assertPublicPath(path) {
  const parts = path.split("/");
  if (isAbsolute(path) || /[\\\u0000-\u001f\u007f]/.test(path) || parts.some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) {
    throw new Error("Export contains an unsafe path or Git metadata");
  }
  if (parts.some((part) => ["node_modules", "dist", "data", "team-profile.local"].includes(part))) {
    throw new Error("Export contains generated dependencies or private local data");
  }
  const name = parts.at(-1);
  if ((/^\.env(?:\.|$)/i.test(name) && name !== ".env.example") ||
      /oauth-tokens|\.(?:pem|key)$|^\.(?:npmrc|netrc)$|^credentials(?:\.|$)/i.test(name)) {
    throw new Error("Export contains a secret-bearing filename");
  }
}

/** Apply the frozen commit's own `.gitattributes` the way `git archive` does:
 * a path is left out when it, or any parent directory (checked with a trailing
 * slash so directory-only patterns match), has `export-ignore` set. This copy
 * keeps the committed bytes, so `export-subst` is refused rather than applied.
 * System and global attribute files are ignored for a reproducible result. */
export function exportIgnoredPaths(repoRoot, commit, fullPaths) {
  const queries = new Set();
  for (const fullPath of fullPaths) {
    const parts = fullPath.split("/");
    for (let depth = 1; depth < parts.length; depth++) queries.add(parts.slice(0, depth).join("/") + "/");
    queries.add(fullPath);
  }
  if (!queries.size) return [];
  let output;
  try {
    output = execFileSync("git", ["-C", repoRoot, "-c", "core.attributesFile=/dev/null", "check-attr", "-z", "--stdin", `--source=${commit}`, "export-ignore", "export-subst"], {
      input: [...queries].join("\0") + "\0", maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_ATTR_NOSYSTEM: "1" },
    }).toString().split("\0");
  } catch {
    throw new Error("Could not read the commit's export attributes; Git 2.40 or later is required");
  }
  const ignored = new Set();
  for (let index = 0; index + 2 < output.length; index += 3) {
    const [path, attribute, value] = output.slice(index, index + 3);
    if (attribute === "export-subst" && value === "set") throw new Error("Export refuses export-subst attributes; a raw-blob copy cannot reproduce them");
    if (attribute === "export-ignore" && value === "set") ignored.add(path);
  }
  return fullPaths.filter((fullPath) => {
    const parts = fullPath.split("/");
    if (ignored.has(fullPath)) return true;
    for (let depth = 1; depth < parts.length; depth++) if (ignored.has(parts.slice(0, depth).join("/") + "/")) return true;
    return false;
  });
}

/** Refuse symlinks and nested Git databases, including case variants. This
 * runs again before scanning; no directory traversal follows a symlink. */
export async function snapshotFiles(root) {
  const files = [];
  async function walk(directory, prefix = "") {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const path = prefix + item.name;
      assertPublicPath(path);
      if (item.isSymbolicLink()) throw new Error("Export must not contain symlinks");
      if (item.isDirectory()) await walk(join(directory, item.name), path + "/");
      else if (item.isFile()) files.push({ path, sha256: sha256(await readFile(join(root, path))) });
      else throw new Error("Export must contain only regular files and directories");
    }
  }
  await walk(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export async function exportPublic({ projectRoot, ref, destination }) {
  if (!ref || !destination) throw new Error("Use --ref COMMIT and --out NEW_DIRECTORY");
  projectRoot = await realpath(projectRoot);
  const repoRoot = git(projectRoot, ["rev-parse", "--show-toplevel"]).toString().trim();
  const subtree = relative(repoRoot, projectRoot).split(sep).join("/");
  const scope = subtree || ".";
  if (git(repoRoot, ["status", "--porcelain=v1", "--untracked-files=all", "--", scope]).length) {
    throw new Error("Commit the reviewed public-folder changes first; exports must come from a frozen clean tree");
  }
  const commit = git(repoRoot, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]).toString().trim();
  // The caller supplies an existing parent, and neither output may exist.
  const parent = await realpath(dirname(resolve(destination)));
  const output = join(parent, relative(dirname(resolve(destination)), resolve(destination)));
  if (inside(repoRoot, output)) throw new Error("Choose an export directory outside the source repository");
  const evidence = output + ".evidence";
  for (const path of [output, evidence]) {
    try { await lstat(path); } catch (error) { if (error.code === "ENOENT") continue; throw error; }
    throw new Error("Export and evidence directories must not already exist");
  }
  const tree = git(repoRoot, ["ls-tree", "-rz", "--full-tree", commit, "--", scope]).toString().split("\0").filter(Boolean).map((line) => {
    const tab = line.indexOf("\t");
    const header = line.slice(0, tab), fullPath = line.slice(tab + 1);
    const [mode, type, oid] = header.split(" ");
    if (subtree && !fullPath.startsWith(subtree + "/")) throw new Error("Git tree escaped the selected folder");
    return { path: subtree ? fullPath.slice(subtree.length + 1) : fullPath, fullPath, mode, type, oid };
  });
  const excluded = new Set(exportIgnoredPaths(repoRoot, commit, tree.map((entry) => entry.fullPath)));
  const entries = tree.filter((entry) => !excluded.has(entry.fullPath)).map(({ path, mode, type, oid }) => {
    assertPublicPath(path);
    if (type !== "blob" || !["100644", "100755"].includes(mode)) throw new Error("Export refuses symlinks, submodules and nonregular entries");
    return { path, mode, oid };
  });
  const excludedByExportIgnore = tree.filter((entry) => excluded.has(entry.fullPath)).map((entry) => entry.path).sort();
  if (!entries.length) throw new Error("The selected commit has no public-folder files");
  await mkdir(output, { mode: 0o700 });
  let evidenceCreated = false;
  try {
    await mkdir(evidence, { mode: 0o700 });
    evidenceCreated = true;
    for (const entry of entries) {
      const data = git(repoRoot, ["cat-file", "blob", entry.oid]);
      const target = join(output, entry.path);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, data, { flag: "wx", mode: entry.mode === "100755" ? 0o700 : 0o600 });
    }
    const files = await snapshotFiles(output);
    const manifest = { format: 1, commit, exportedAt: new Date().toISOString(), files, excludedByExportIgnore, publicationApproval: "not recorded by this tool" };
    await writeFile(join(evidence, "export-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    return { output, evidence, commit, files: files.length, excludedByExportIgnore: excludedByExportIgnore.length };
  } catch (error) {
    // Only remove directories this invocation just created, never source data.
    await rm(output, { recursive: true, force: true });
    if (evidenceCreated) await rm(evidence, { recursive: true, force: true });
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== "--ref" || args[2] !== "--out") {
    console.error("Usage: node scripts/export-public.mjs --ref COMMIT --out NEW_DIRECTORY");
    process.exitCode = 2;
    return;
  }
  const result = await exportPublic({ projectRoot: fileURLToPath(new URL("..", import.meta.url)), ref: args[1], destination: args[3] });
  console.log(`Exported ${result.files} files at ${result.commit} (${result.excludedByExportIgnore} left out by export-ignore); no Git database was copied.`);
  console.log("Private candidate only. Run scripts/scan-public-export.mjs on the export and complete the human release checklist before publication.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => { console.error("Export refused or failed. Check the frozen ref, clean public tree, safe tracked files and a new destination outside the repository; nothing was published."); process.exitCode = 1; });
}
