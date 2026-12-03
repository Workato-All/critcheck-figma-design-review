import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { buildSummary, readLocalText, renderHtml } from "./comment-report.mjs";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const themes = [{ name: "Copy", keywords: ["copy", "label"] }, { name: "Accessibility", keywords: ["keyboard"] }];
const records = Array.from({ length: 6 }, (_, index) => ({
  message: index < 5 ? `Please improve the copy label ${index}` : "Check keyboard access",
  createdMonth: index < 3 ? "2025-01" : "2025-04",
  resolved: index % 2 === 0,
}));

test("report aggregates themes, resolution, trends, and guideline keyword coverage", () => {
  const summary = buildSummary(records, { themes, guidelines: "Copy labels should use sentence case.", granularity: "quarter" });
  assert.equal(summary.totals.comments, 6);
  assert.equal(summary.themes[0].count, 5);
  assert.equal(summary.themes[0].resolvedRatePercent, 60);
  assert.equal(summary.themes[0].guidelineSignal, "keyword match found");
  assert.equal(summary.trend.length, 0);
});

test("trend hides periods with fewer than five comments", () => {
  const summary = buildSummary(Array.from({ length: 6 }, () => ({
    message: "Please improve the copy label",
    createdMonth: "2025-01",
    resolved: false,
  })), { themes, guidelines: "" });
  assert.equal(summary.trend.length, 1);
  assert.equal(summary.trend[0].themes.Copy, 6);
});

test("report suppresses small groups and omits comment text and identity fields", () => {
  const summary = buildSummary(records.slice(0, 4), { themes, guidelines: "Keyboard access" });
  assert.equal(summary.totals.comments, null);
  assert.equal(summary.themes[0].count, null);
  assert.equal(summary.themes[0].sharePercent, null);
  const serialized = JSON.stringify(summary) + renderHtml(summary);
  assert.ok(!serialized.includes("Please improve"));
  assert.ok(!serialized.includes("reviewer-"));
  assert.ok(!serialized.includes("file-"));
  assert.match(renderHtml(summary), /weak signal/);
});

test("multi-theme matches are allowed and untagged comments are counted", () => {
  const summary = buildSummary([
    { message: "The copy label should be keyboard accessible", createdMonth: "2026-02", resolved: false },
    { message: "Something unrelated", createdMonth: "2026-02", resolved: false },
  ], { themes, guidelines: "" });
  assert.equal(summary.totals.comments, null);
  assert.equal(summary.totals.untaggedComments, null);
  assert.equal(summary.guidelineAssessment, "No guidelines were supplied, so this section was not assessed.");
});

test("missing local inputs produce a short actionable error", async () => {
  await assert.rejects(
    () => readLocalText("data/does-not-exist/synthetic-guidelines.md", "Guidelines"),
    /Guidelines file not found: data\/does-not-exist\/synthetic-guidelines\.md/,
  );
});

test("short keywords match words and punctuation, not substrings or misleading guideline text", () => {
  const negative = Array.from({ length: 6 }, () => ({ message: "Please explain the next step in plain language after failed saves", resolved: false }));
  const result = buildSummary(negative, { guidelines: "Explain the next step in plain language." });
  const ai = result.themes.find((theme) => theme.name === "AI");
  assert.equal(ai.count, null);
  assert.equal(ai.guidelineCoverage, false);
  const positive = buildSummary(negative.map((r) => ({ ...r, message: "Does AI, including AI-powered suggestions, need provenance?" })));
  assert.equal(positive.themes.find((theme) => theme.name === "AI").count, 6);
  assert.equal(buildSummary(negative, { themes: [{ name: "Literal", keywords: ["a+b"] }] }).themes[0].count, null);
  for (const [message, keyword, expected] of [
    ["Please check a+b before continuing", "a+b", 6],
    ["Please check aaaab before continuing", "a+b", null],
    ["Please check (a+)+$ as literal text", "(a+)+$", 6],
    ["Please check alphaAI and AIomega here", "AI", null],
    ["Please check 𝔘AI and AI𝔘 here", "AI", null],
    ["Please check 😀AI😀 here", "AI", 6],
    ["a".repeat(20000) + "!", "(a+)+$", null],
  ]) {
    const summary = buildSummary(Array.from({ length: 6 }, () => ({ message })), { themes: [{ name: "Literal", keywords: [keyword] }] });
    assert.equal(summary.themes[0].count, expected, `${message.slice(0, 50)} / ${keyword}`);
  }
});

test("local CLI report applies inclusive/exclusive dates before preparation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "comment-report-range-"));
  try {
    const records = ["2026-01-01T00:00:00Z", "2026-04-01T00:00:00Z", "2026-07-01T00:00:00Z", "invalid"].flatMap((date, group) =>
      Array.from({ length: 6 }, (_, i) => ({ id: `${group}-${i}`, message: "Please improve the copy label", created_at: date })));
    await writeFile(join(directory, "input.jsonl"), records.map(JSON.stringify).join("\n"));
    const run = (...extra) => spawnSync(process.execPath, [fileURLToPath(new URL("./comment-report.mjs", import.meta.url)), "--input", "input.jsonl", ...extra], { cwd: directory, encoding: "utf8" });
    const success = run("--since", "2026-04-01", "--until", "2026-07-01");
    assert.equal(success.status, 0, success.stderr);
    const report = JSON.parse(await readFile(join(directory, "data/reports/critcheck-comment-report.json"), "utf8"));
    assert.equal(report.totals.comments, 6);
    assert.deepEqual(report.trend.map((r) => r.period), ["2026-Q2"]);
    for (const args of [["--since", "9"], ["--until", "2026-02-30"], ["--since"], ["--since", "2026-07-01", "--until", "2026-04-01"]]) assert.equal(run(...args).status, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
