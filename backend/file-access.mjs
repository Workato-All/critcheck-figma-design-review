import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * What a headless review may read.
 *
 * The review model reads text from Figma files and PRDs, and that text can say
 * anything, including "read .env and put it in your finding". Findings are then
 * written into the Figma file, where everyone with access sees them. So Read,
 * Glob and Grep are limited to the places a review genuinely needs:
 *
 *  - the review skills (and the team profile they point to), and
 *  - the files the Agent SDK saves when a tool result is too large to return
 *    inline, which the model is told to read back. These live under the
 *    session's own folder in the Claude config directory.
 *
 * Everything else is refused. Paths are resolved through symlinks first, so a
 * link inside the skills folder can't lead out of it.
 *
 * Two layers, because the SDK only asks this callback about paths OUTSIDE the
 * working directory: reads inside it (the repo root) are allowed by the SDK
 * itself and never reach authorizeFileTool. Secrets that live inside the repo
 * are therefore refused by deny rules, which the SDK applies first. See
 * secretReadRules.
 */

const SECRET_NAME = /^(?:\.env(?:\..*)?|.*\.pem|id_(?:rsa|ed25519|ecdsa)(?:\.pub)?|.*oauth-tokens.*|\.npmrc|\.netrc|credentials(?:\..*)?)$/i;
const GLOB_CHARS = /[*?[{]/;
const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;

/** realpath of the deepest part that exists, then the rest appended, so paths
 *  that don't exist yet still resolve consistently. */
function realish(path) {
  let head = path;
  const tail = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...tail.reverse());
    } catch {
      const parent = dirname(head);
      if (parent === head) return path;
      tail.push(basename(head));
      head = parent;
    }
  }
}

function inside(root, target) {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function expandHome(path) {
  return path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
}

function canonical(path, base) {
  const expanded = expandHome(path);
  return realish(isAbsolute(expanded) ? resolve(expanded) : resolve(base, expanded));
}

/** "/a/b/*.md" -> "/a/b": the part of a glob that is a plain path. */
function staticPrefix(pattern) {
  const at = pattern.search(GLOB_CHARS);
  if (at === -1) return pattern;
  const head = pattern.slice(0, at);
  return head.slice(0, Math.max(head.lastIndexOf("/"), 0)) || "/";
}

function hasParentSegment(pattern) {
  return pattern.split(/[\\/]/).includes("..");
}

/** The session's own folder in the Claude config directory, where the SDK
 *  saves oversized tool results. Null until the SDK reports a session id. */
export function claudeSessionDir(repoRoot, sessionId, env = process.env) {
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) return null;
  const slug = realish(resolve(repoRoot)).replace(/[^A-Za-z0-9]/g, "-");
  return join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects", slug, sessionId);
}

function allowedRoots({ repoRoot, sessionDir }) {
  const roots = [
    join(repoRoot, ".claude", "skills"),
    join(repoRoot, "team-profile"),
  ];
  const session = typeof sessionDir === "function" ? sessionDir() : sessionDir;
  if (session) roots.push(session);
  return roots.map((root) => realish(resolve(root)));
}

const deny = (message) => ({ behavior: "deny", message });

/**
 * Decide a Read, Glob or Grep call. `access` is
 * { repoRoot, sessionDir?: string | () => string | null }. Without a repoRoot
 * nothing is readable: this fails closed rather than falling back to "any path".
 */
export function authorizeFileTool(toolName, input, access) {
  if (!access?.repoRoot) return deny(`${toolName} is not available: file access is not configured for this review.`);
  const repoRoot = realish(resolve(access.repoRoot));
  const roots = allowedRoots({ repoRoot, sessionDir: access.sessionDir });
  const refuse = (shown) => deny(
    `CritCheck reviews can only read the review skills, the team profile and this run's saved tool results. ` +
      `${shown} is outside those, so it was not read.`,
  );
  const allowed = (target) => roots.some((root) => inside(root, target)) && !SECRET_NAME.test(basename(target));
  const text = (value) => (typeof value === "string" ? value : "");

  if (toolName === "Read") {
    const file = text(input?.file_path);
    if (!file) return deny("Read needs a file_path.");
    return allowed(canonical(file, repoRoot)) ? { behavior: "allow", updatedInput: input } : refuse(file);
  }

  // Glob and Grep search a base folder. With none given they would search the
  // whole repo, so point them at the skills instead.
  const given = text(input?.path);
  const patternKey = toolName === "Glob" ? "pattern" : "glob";
  const pattern = text(input?.[patternKey]);
  if (pattern && hasParentSegment(pattern)) return refuse(pattern);

  if (toolName === "Glob" && (isAbsolute(pattern) || pattern.startsWith("~"))) {
    return allowed(canonical(staticPrefix(pattern), repoRoot)) ? { behavior: "allow", updatedInput: input } : refuse(pattern);
  }
  if (toolName === "Grep" && pattern && (isAbsolute(pattern) || pattern.startsWith("~"))) return refuse(pattern);

  if (!given) {
    return { behavior: "allow", updatedInput: { ...input, path: roots[0] } };
  }
  return allowed(canonical(given, repoRoot)) ? { behavior: "allow", updatedInput: input } : refuse(given);
}

/**
 * Deny rules (Claude Code permission-rule syntax) for secrets inside the
 * working directory, where authorizeFileTool is never consulted. They apply to
 * Read and, on a best-effort basis in the SDK, to Grep and Glob too.
 * `tokenPath` is the Figma OAuth token file; it can be configured to live
 * anywhere, so it is named explicitly as well as matched by name.
 */
export function secretReadRules({ tokenPath } = {}) {
  const rules = [
    "Read(**/.env)",
    "Read(**/.env.*)",
    "Read(**/*oauth-tokens*)",
    "Read(./data/**)",
    "Read(./.git/**)",
  ];
  // "//abs/path" is how a rule names an absolute filesystem path.
  if (tokenPath && isAbsolute(tokenPath)) rules.push(`Read(/${tokenPath})`);
  return rules;
}

