#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { snapshotFiles } from "./export-public.mjs";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const keys = ["RuleID", "File", "StartLine", "EndLine", "Commit", "Fingerprint"];

/** Scan the exact exported bytes before installing dependencies or running
 * project code. Logs stay private and reports never contain match/secret text.
 * `denylist` is the absolute path of the private organisation denylist, or
 * `false` to run generic public-content rules only; it is never chosen
 * silently, because the disposable copy has no parent folder to find it in. */
export async function scanPublicExport({ directory, gitleaks, config, denylist, runChecks }) {
  if (!isAbsolute(gitleaks || "") || !isAbsolute(config || "")) throw new Error("Supply absolute paths to a verified Gitleaks executable and reviewed config");
  directory = await realpath(directory);
  for (const path of [await realpath(gitleaks), await realpath(config)]) {
    const rel = relative(directory, path);
    if (!rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))) {
      throw new Error("The verified scanner and reviewed config must be outside the export");
    }
  }
  if (denylist === undefined) throw new Error("Choose the public-content rules explicitly: pass the organisation denylist path, or false for generic rules only");
  let publicContentRules = { mode: "generic rules only (explicitly requested)" };
  if (denylist !== false) {
    if (!isAbsolute(denylist || "")) throw new Error("Supply an absolute path to the organisation denylist");
    denylist = await realpath(denylist);
    const rel = relative(directory, denylist);
    if (!rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))) throw new Error("The organisation denylist must stay outside the export");
    const raw = await readFile(denylist);
    let rules;
    try { rules = JSON.parse(raw).rules; } catch { rules = undefined; }
    if (!Array.isArray(rules) || !rules.length) throw new Error("The organisation denylist has no readable rules");
    publicContentRules = { mode: "organisation denylist", rules: rules.length, sha256: sha256(raw) };
  }
  const evidence = directory + ".evidence";
  const manifest = JSON.parse(await readFile(join(evidence, "export-manifest.json"), "utf8"));
  const files = await snapshotFiles(directory);
  if (JSON.stringify(files) !== JSON.stringify(manifest.files)) throw new Error("Export contents differ from the recorded commit snapshot; export again");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GITLEAKS_")));
  const report = join(evidence, "gitleaks-locations.json");
  const args = ["dir", directory, `--config=${config}`, "--redact=100", "--no-banner", "--no-color",
    "--ignore-gitleaks-allow", "--gitleaks-ignore-path=/dev/null", "--max-decode-depth=5", "--max-archive-depth=5",
    "--report-format=json", `--report-path=${report}`];
  const scan = spawnSync(gitleaks, args, { env, cwd: evidence, encoding: "utf8" });
  // The scanner creates its report with default permissions; keep it private.
  await chmod(report, 0o600).catch(() => {});
  let findings;
  try { findings = JSON.parse(await readFile(report, "utf8")); }
  catch { await writeFile(report, '{"error":"incomplete scanner report"}\n', { mode: 0o600 }); throw new Error("Scanner did not produce a complete report; no checks were run"); }
  if (!Array.isArray(findings)) {
    await writeFile(report, '{"error":"invalid scanner report"}\n', { mode: 0o600 });
    throw new Error("Scanner report was invalid");
  }
  const locations = findings.map((finding) => Object.fromEntries(keys.filter(key => finding[key] !== undefined).map(key => [key, finding[key]])));
  await writeFile(report, JSON.stringify(locations, null, 2) + "\n", { mode: 0o600 });
  const version = spawnSync(gitleaks, ["version"], { env, encoding: "utf8" });
  const scannerError = !!scan.error || /\b(?:ERR|FTL)\b/.test(scan.stderr || "");
  const result = {
    commit: manifest.commit, scannedAt: new Date().toISOString(), files: files.length, findings: findings.length,
    gitleaksVersion: version.stdout?.trim().match(/^v?\d+\.\d+\.\d+$/)?.[0] || "unverified",
    executableSha256: sha256(await readFile(gitleaks)), configSha256: sha256(await readFile(config)),
    publicContentRules,
    exit: scan.status, scannerError, projectChecks: [], publicationApproval: "requires human approval",
  };
  await writeFile(join(evidence, "scan-summary.json"), JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
  if (scannerError || scan.status !== 0 || version.status !== 0 || result.gitleaksVersion === "unverified" || findings.length) throw new Error("Scanner failed or reported matches; review sanitized locations privately before continuing");
  const checkEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/TOKEN|SECRET|PASSWORD|CREDENTIAL|API_KEY|AUTH/i.test(key) && !/^npm_config_/i.test(key) && !["NODE_OPTIONS", "NODE_PATH", "PUBLIC_CONTENT_DENYLIST"].includes(key),
  ));
  if (denylist !== false) checkEnv.PUBLIC_CONTENT_DENYLIST = denylist;
  for (const name of ["npm-user.npmrc", "npm-global.npmrc"]) await writeFile(join(evidence, name), "", { mode: 0o600 });
  Object.assign(checkEnv, {
    npm_config_userconfig: join(evidence, "npm-user.npmrc"), npm_config_globalconfig: join(evidence, "npm-global.npmrc"),
    npm_config_registry: "https://registry.npmjs.org/", npm_config_ignore_scripts: "true", npm_config_fund: "false",
  });
  const checks = runChecks || ((cwd, args, env) => {
    const command = process.platform === "win32" ? "npm.cmd" : "npm";
    return spawnSync(command, args, { cwd, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  });
  // Dependencies/native SDK binaries and build outputs must never become part
  // of the source export. Validate in a disposable copy beside its evidence.
  const validationRoot = await mkdtemp(join(evidence, "validation-"));
  const validation = join(validationRoot, "project");
  try {
    await cp(directory, validation, { recursive: true, errorOnExist: true, force: false });
    for (const path of ["package-lock.json", "backend/package-lock.json"]) {
      const lock = JSON.parse(await readFile(join(validation, path), "utf8"));
      if (Object.entries(lock.packages || {}).some(([name, pkg]) => name &&
          (!pkg.resolved?.startsWith("https://registry.npmjs.org/") || !pkg.integrity))) {
        throw new Error("Review nonregistry or unverified dependency archives before installing this export");
      }
    }
    for (const [cwd, args] of [
      [validation, ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]],
      [join(validation, "backend"), ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]],
      [validation, ["run", "check:public"]],
      [validation, ["run", "verify"]],
      [validation, ["audit", "--omit=dev", "--audit-level=high"]],
      [join(validation, "backend"), ["audit", "--omit=dev", "--audit-level=high"]],
    ]) {
      const check = checks(cwd, args, checkEnv);
      // Do not echo test/provider output or possible secrets into the terminal.
      const entry = { command: ["npm", ...args], directory: cwd === validation ? "." : "backend", exit: check.status };
      const output = String(check.stdout ?? "");
      if (args.join(" ") === "run verify") entry.tests = [...output.matchAll(/\btests (\d+)/g)].map((match) => Number(match[1]));
      result.projectChecks.push(entry);
      await writeFile(join(evidence, "scan-summary.json"), JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
      if (check.error || check.status !== 0) throw new Error("An exported-project check failed; inspect safely before rerunning and keep the candidate private");
      if (args.join(" ") === "run check:public" && !(denylist === false
        ? output.includes("no organisation denylist found")
        : output.includes(`including ${publicContentRules.rules} from the organisation denylist`))) {
        throw new Error("check:public did not apply the selected public-content rules; keep the candidate private");
      }
    }
  } finally {
    await rm(validationRoot, { recursive: true, force: true });
  }
  if (JSON.stringify(await snapshotFiles(directory)) !== JSON.stringify(manifest.files)) throw new Error("Export changed during validation; discard the result and export again");
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const value = (flag) => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : undefined; };
  const noDenylist = args.includes("--no-denylist");
  if (!value("--dir") || !value("--gitleaks") || !value("--config") || noDenylist === Boolean(value("--denylist"))) {
    console.error("Usage: node scripts/scan-public-export.mjs --dir EXPORT --gitleaks VERIFIED_EXECUTABLE --config REVIEWED_CONFIG (--denylist PRIVATE_DENYLIST | --no-denylist)");
    process.exitCode = 2;
    return;
  }
  const result = await scanPublicExport({ directory: value("--dir"), gitleaks: value("--gitleaks"), config: value("--config"), denylist: noDenylist ? false : value("--denylist") });
  console.log(`Rescanned ${result.files} exported files at ${result.commit}: zero scanner matches; project checks passed (${result.publicContentRules.mode}).`);
  console.log("This checks the exported snapshot only. Legal, Security, ownership and publication approvals remain separate.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => { console.error("Export rescan failed or remains blocked; no credential values are printed and nothing was published. Review the private evidence directory."); process.exitCode = 1; });
}
