import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

// The backend spawns the MCP server from dist/, which is gitignored and only
// rebuilt by hand in local dev. A dist/ older than src/ once made every review
// stage findings in an old shape that the backend then silently discarded, so
// the plugin reported "finished" with nothing to add. Nothing else notices the
// skew, so check it directly.

function sourceFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(path));
    // Tests compile into dist/ too, but they never affect what the server does.
    else if (/\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) found.push(path);
  }
  return found;
}

/** Compare each src/*.ts to the dist/*.js it compiles to. tsc rewrites every
 *  output it emits, so a source newer than its output means a build was missed.
 *  Returns { state: "fresh" | "stale" | "missing" | "unknown", files }.
 *  "unknown" means there is no src/ to judge against (a deploy that ships only
 *  dist/) or it could not be read — never a reason to block a review. */
export function mcpBuildStatus(repoRoot) {
  const srcDir = join(repoRoot, "src");
  const distDir = join(repoRoot, "dist");
  try {
    const sources = sourceFiles(srcDir);
    if (!sources.length) return { state: "unknown", files: [] };
    const stale = [];
    for (const source of sources) {
      const name = relative(srcDir, source).split(sep).join("/").replace(/\.ts$/, "");
      let built;
      try {
        built = statSync(join(distDir, `${name}.js`));
      } catch {
        stale.push(name);
        continue;
      }
      if (built.mtimeMs < statSync(source).mtimeMs) stale.push(name);
    }
    try {
      statSync(join(distDir, "index.js"));
    } catch {
      return { state: "missing", files: stale };
    }
    return stale.length ? { state: "stale", files: stale } : { state: "fresh", files: [] };
  } catch {
    return { state: "unknown", files: [] };
  }
}

/** A plain-language warning for the plugin and the backend log, or null when
 *  the build is fine. The MCP server starts fresh for every review, so a
 *  rebuild takes effect on the next run without restarting the backend. */
export function mcpBuildProblem(status, repoRoot) {
  const where = repoRoot ? `in ${repoRoot}` : "in the CritCheck folder";
  if (status.state === "missing") {
    return `The review tools haven't been built yet. Run \`npm run build\` ${where}, then start the check again.`;
  }
  if (status.state === "stale") {
    const shown = status.files.slice(0, 3).join(", ");
    const more = status.files.length > 3 ? ` and ${status.files.length - 3} more` : "";
    return `The review tools are out of date (${shown}${more} changed since the last build), so findings may not reach Figma. Run \`npm run build\` ${where}, then start the check again.`;
  }
  return null;
}
