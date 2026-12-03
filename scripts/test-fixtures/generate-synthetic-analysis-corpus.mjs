import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { prepareRecords } from "../prepare-comment-corpus.mjs";

// Deliberate repetition tests that the analyst distinguishes comments from
// independent observations. These are invented decisions, not research findings.
export function syntheticAnalysisRecords() {
  const messages = [
    "The charge appears only after approval but confirmation happens beforehand. Which amount do we promise?",
    "Revoking a credential must stop tasks already queued, otherwise revocation is misleading.",
    "Restoring a saved draft should preserve its original author rather than assigning ownership to the restorer.",
  ];
  return prepareRecords(Array.from({ length: 18 }, (_, i) => ({
    fileKey: "SYNTHETIC_EXPLORATION", id: String(i), user: { id: `SYNTHETIC_REVIEWER_${i % 3}` },
    message: messages[Math.floor(i / 6)],
    created_at: i % 2 ? "2026-04-01T00:00:00Z" : "2025-04-01T00:00:00Z",
    resolved_at: i % 3 ? null : "2026-05-01T00:00:00Z",
  })), { salt: "public-synthetic-analysis-fixture-only" });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = resolve("data/prepared/synthetic-analysis.jsonl");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, syntheticAnalysisRecords().map(JSON.stringify).join("\n") + "\n", { mode: 0o600 });
  console.log(`Wrote 18 synthetic prepared comments to ${path}; these contain only three distinct messages.`);
}
