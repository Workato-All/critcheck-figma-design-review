import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const synthetic = [
  "Could we adjust the color contrast for this button?",
  "The interaction should explain what happens after a failed save.",
  "Please align the card layout with the responsive grid.",
  "This data field needs a clearer label and validation state.",
  "Use the same naming pattern as the other actions.",
  "This control appears outside the current product scope.",
  "Can we reuse the consistent navigation pattern here?",
  "The loading and empty states need to cover this edge case.",
  "Please make this action work with keyboard navigation.",
  "The copy should explain the next step in plain language.",
  "The AI response should identify its source and allow retry.",
  "This comment does not match any configured theme words.",
];
const records = Array.from({ length: 50_000 }, (_, index) => ({
  fileKey: `SYNTHETIC_FILE_${index % 80}`,
  id: `SYNTHETIC_COMMENT_${index}`,
  user: { id: `SYNTHETIC_REVIEWER_${index % 40}` },
  message: synthetic[(index * 7) % synthetic.length],
  created_at: new Date(Date.UTC(2020 + (index % 7), (index * 5) % 12, (index % 27) + 1)).toISOString(),
  resolved_at: index % 3 === 0 ? "2026-01-01T00:00:00Z" : null,
}));
const output = resolve("data/private/synthetic-comments.jsonl");
await mkdir(dirname(output), { recursive: true });
await writeFile(output, records.map((record) => JSON.stringify(record)).join("\n") + "\n", { mode: 0o600 });
console.log(`Wrote ${records.length} synthetic comments to ${output}`);
