#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
for (const lockName of ["package-lock.json", "backend/package-lock.json"]) {
  const lock = JSON.parse(await readFile(resolve(root, lockName), "utf8"));
  const packages = Object.entries(lock.packages)
    .filter(([path, value]) => path && value?.version)
    .map(([path, value]) => ({
      name: path.replace(/^.*node_modules\//, ""),
      version: value.version,
      license: value.license ?? "MISSING",
    }));
  const licenseCounts = Object.entries(
    packages.reduce((counts, pkg) => ({ ...counts, [pkg.license]: (counts[pkg.license] ?? 0) + 1 }), {}),
  ).sort(([a], [b]) => a.localeCompare(b));
  console.log(`\n${lockName}: ${packages.length} locked packages`);
  for (const [license, count] of licenseCounts) console.log(`- ${license}: ${count}`);
  const manual = packages.filter((pkg) => /MISSING|UNKNOWN|SEE LICENSE|GPL|AGPL/i.test(pkg.license));
  if (manual.length) {
    console.log("Manual review required:");
    for (const pkg of manual) console.log(`- ${pkg.name}@${pkg.version}: ${pkg.license}`);
  }
}
