#!/usr/bin/env node

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { restrictToOwner } from "../backend/private-file.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { prepareRecords } from "./prepare-comment-corpus.mjs";
import { main as exportComments } from "./export-figma-comments.mjs";
import { dateRange, filterDates, optionValue } from "./comment-dates.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_THEMES = [
  { name: "Visual craft", keywords: ["color", "colour", "contrast", "spacing", "typography", "visual", "icon", "alignment"] },
  { name: "Interaction", keywords: ["interaction", "click", "tap", "hover", "focus", "navigation", "flow", "affordance"] },
  { name: "Layout", keywords: ["layout", "grid", "position", "alignment", "padding", "margin", "responsive"] },
  { name: "Data model", keywords: ["data", "field", "schema", "record", "entity", "model", "attribute"] },
  { name: "Naming", keywords: ["name", "naming", "label", "terminology", "term"] },
  { name: "Scope", keywords: ["scope", "requirement", "out of scope", "prd", "product requirement"] },
  { name: "Consistency", keywords: ["consistency", "consistent", "pattern", "standard", "reuse"] },
  { name: "Edge states", keywords: ["empty state", "loading", "error state", "success state", "edge case", "permission", "failure"] },
  { name: "Accessibility", keywords: ["accessibility", "accessible", "screen reader", "keyboard", "wcag", "alt text"] },
  { name: "Copy", keywords: ["copy", "microcopy", "wording", "sentence", "grammar", "punctuation"] },
  { name: "AI", keywords: [" ai ", "agent", "model", "prompt", "generative", "artificial intelligence"] },
];
const K = 5;

function words(text) { return String(text ?? "").toLocaleLowerCase().replace(/\s+/g, " "); }
function hasKeyword(text, keyword) {
  const source = ` ${words(text)} `;
  const term = words(keyword).trim();
  if (!term) return false;
  // Search literal text; theme files must never become regular expressions.
  for (let index = source.indexOf(term); index !== -1; index = source.indexOf(term, index + 1)) {
    const end = index + term.length;
    // At most two UTF-16 units preserve an adjacent Unicode code point while
    // keeping both literal boundary checks bounded, including astral letters.
    const left = Array.from(source.slice(Math.max(0, index - 2), index)).at(-1) ?? "";
    const right = source.slice(end, end + 2);
    if (!/^[\p{L}\p{N}_]/u.test(left) && !/^[\p{L}\p{N}_]/u.test(right)) return true;
  }
  return false;
}
function period(date, granularity) {
  if (!date) return null;
  const [year, month] = date.split("-");
  if (!year || !month) return null;
  return granularity === "year" ? year : `${year}-Q${Math.ceil(Number(month) / 3)}`;
}
function themeMatches(message, themes) {
  return themes.filter((theme) => theme.keywords.some((keyword) => hasKeyword(message, keyword)));
}
function suppressed(value) { return value < K ? null : value; }

export function buildSummary(records, { themes = DEFAULT_THEMES, guidelines = "", granularity = "quarter" } = {}) {
  const counters = new Map(themes.map((theme) => [theme.name, { total: 0, resolved: 0 }]));
  const periods = new Map();
  let taggedComments = 0;
  let untaggedComments = 0;
  for (const record of records) {
    const matches = themeMatches(record.message, themes);
    if (matches.length) taggedComments++;
    else untaggedComments++;
    const time = period(record.createdMonth, granularity);
    for (const theme of matches) {
      const count = counters.get(theme.name);
      count.total++;
      if (record.resolved) count.resolved++;
      if (time) {
        if (!periods.has(time)) periods.set(time, { total: 0, themes: new Map() });
        const bucket = periods.get(time);
        bucket.themes.set(theme.name, (bucket.themes.get(theme.name) ?? 0) + 1);
      }
    }
    if (time) {
      if (!periods.has(time)) periods.set(time, { total: 0, themes: new Map() });
      periods.get(time).total++;
    }
  }
  const guidelineText = words(guidelines);
  const themesOut = themes.map((theme) => {
    const count = counters.get(theme.name);
    const coveredByGuidelines = Boolean(guidelines) && theme.keywords.some((word) => hasKeyword(guidelineText, word));
    const guidelineSignal = !guidelines ? "not assessed" : coveredByGuidelines ? "keyword match found" : "no keyword match found";
    return {
      name: theme.name,
      count: suppressed(count.total),
      sharePercent: count.total < K || !records.length ? null : Math.round(count.total / records.length * 1000) / 10,
      resolvedRatePercent: count.total < K ? null : Math.round(count.resolved / count.total * 1000) / 10,
      guidelineSignal,
      guidelineCoverage: coveredByGuidelines,
      quiet: count.total < 10,
    };
  });
  const trend = [...periods.entries()].filter(([, bucket]) => bucket.total >= K)
    .sort(([a], [b]) => a.localeCompare(b)).map(([label, bucket]) => ({
      period: label,
      themes: Object.fromEntries(themes.map((theme) => [theme.name, suppressed(bucket.themes.get(theme.name) ?? 0)])),
    }));
  return {
    report: "CritCheck Comment Report",
    generatedAt: new Date().toISOString(),
    granularity,
    privacy: { minimumGroupSize: K, rawCommentTextIncluded: false, peopleOrFilesIncluded: false },
    totals: { comments: suppressed(records.length), taggedComments: suppressed(taggedComments), untaggedComments: suppressed(untaggedComments), themeMatchesMayExceedComments: true },
    themes: themesOut,
    trend,
    guidelineAssessment: guidelines
      ? "Keyword coverage comparison only. It identifies possible gaps and overlaps; it cannot determine semantic agreement or prove that a guideline is followed. Review the source guidance and examples with the team."
      : "No guidelines were supplied, so this section was not assessed.",
  };
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function percent(value) { return value === null ? "Suppressed" : `${value}%`; }
function amount(value) { return value === null ? "Suppressed" : String(value); }

export function renderHtml(summary) {
  const themeRows = summary.themes.map((item) => `<tr><th>${esc(item.name)}</th><td>${amount(item.count)}</td><td>${percent(item.sharePercent)}</td></tr>`).join("");
  const resolvedRows = summary.themes.map((item) => `<tr><th>${esc(item.name)}</th><td>${percent(item.resolvedRatePercent)}</td></tr>`).join("");
  const guidelineRows = summary.themes.map((item) => `<tr><th>${esc(item.name)}</th><td>${esc(item.guidelineSignal)}</td></tr>`).join("");
  const quiet = summary.themes.filter((item) => item.quiet).map((item) => item.name);
  const trendRows = summary.trend.map((row) => `<tr><th>${esc(row.period)}</th>${summary.themes.map((theme) => `<td>${amount(row.themes[theme.name])}</td>`).join("")}</tr>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>CritCheck Comment Report</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:1100px;margin:2rem auto;padding:0 1rem;color:#18212b}h1,h2{line-height:1.2}p{max-width:75ch;color:#465362}table{border-collapse:collapse;width:100%;margin:1rem 0 2rem;font-size:.92rem}th,td{text-align:left;border-bottom:1px solid #d7dde4;padding:.6rem;vertical-align:top}th{background:#f4f6f8}small{color:#56616c}footer{margin-top:2rem;border-top:1px solid #d7dde4;padding-top:1rem}</style></head>
<body><h1>CritCheck Comment Report</h1>
<p>${amount(summary.totals.comments)} team comments analyzed. Generated ${esc(summary.generatedAt.slice(0,10))}. Themes can overlap, so shares may add up to more than 100%. ${amount(summary.totals.untaggedComments)} comments matched no configured theme.</p>
<h2>What you comment on most</h2><p>Theme counts are team-level. Groups below ${K} comments are suppressed.</p>
<table><thead><tr><th>Theme</th><th>Comments</th><th>Share of all comments</th></tr></thead><tbody>${themeRows}</tbody></table>
<h2>What tends to get resolved</h2><p>Resolution is a weak signal: an open thread may be an active discussion. Rates are shown only for themes with at least ${K} comments.</p>
<table><thead><tr><th>Theme</th><th>Resolved comments</th></tr></thead><tbody>${resolvedRows}</tbody></table>
<h2>What rarely comes up</h2><p>${quiet.length ? `Quiet themes in this corpus: ${quiet.map(esc).join(", ")}.` : "No theme with a reportable count was below 10 comments."} A quiet theme can mean the system handles it, or that nobody is looking.</p>
<h2>Where comments and guidelines may diverge</h2><p>${esc(summary.guidelineAssessment)}</p>
<table><thead><tr><th>Theme</th><th>Guideline keyword signal</th></tr></thead><tbody>${guidelineRows}</tbody></table>
<p>Keyword matches are a prompt for team review, not a finding that a person or team violated a rule.</p>
<h2>Trend by ${summary.granularity}</h2>${summary.trend.length ? `<table><thead><tr><th>Period</th>${summary.themes.map((theme) => `<th>${esc(theme.name)}</th>`).join("")}</tr></thead><tbody>${trendRows}</tbody></table>` : `<p>No valid dates were available for a trend.</p>`}
<footer><small>Raw comment text, reviewer identifiers, and file identifiers are not included. Counts under ${K} are suppressed. Next steps: review the quiet themes and possible guideline gaps with your design team; adjust the theme keywords and run this report again next quarter. To draft candidate standards, run <code>/build-team-profile</code> on the locally prepared corpus. Owner approval remains required.</small></footer></body></html>`;
}

async function loadJsonLines(path) {
  const text = await readLocalText(path, "Input corpus");
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}
export async function readLocalText(path, label) {
  try {
    return await readFile(resolve(path), "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") throw new Error(`${label} file not found: ${path}`);
    throw error;
  }
}
function parseArgs(argv) {
  const args = { out: "data/reports/critcheck-comment-report.html", json: "data/reports/critcheck-comment-report.json", granularity: "quarter", minWords: 4 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--team") args.team = optionValue(argv, i++);
    else if (argv[i] === "--file") (args.files ??= []).push(optionValue(argv, i++));
    else if (argv[i] === "--input") args.input = optionValue(argv, i++);
    else if (argv[i] === "--guidelines") args.guidelinesPath = optionValue(argv, i++);
    else if (argv[i] === "--themes") args.themesPath = optionValue(argv, i++);
    else if (argv[i] === "--since") args.since = optionValue(argv, i++);
    else if (argv[i] === "--until") args.until = optionValue(argv, i++);
    else if (argv[i] === "--out") args.out = optionValue(argv, i++);
    else if (argv[i] === "--json") args.json = optionValue(argv, i++);
    else if (argv[i] === "--granularity") args.granularity = optionValue(argv, i++);
    else if (argv[i] === "--help" || argv[i] === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.help && !args.input && !args.team && !args.files?.length) throw new Error("Choose --team, --file, or --input");
  if (args.granularity !== "year" && args.granularity !== "quarter") throw new Error("--granularity must be year or quarter");
  dateRange(args.since, args.until);
  if ([Boolean(args.input), Boolean(args.team), Boolean(args.files?.length)].filter(Boolean).length > 1) throw new Error("Choose only one of --input, --team, or --file");
  return args;
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log("Usage: npm run comments:report -- --team <Figma team ID> --guidelines <guidelines.md> [--out report.html] [--json report.json]\n       npm run comments:report -- --input comments.jsonl [--guidelines guidelines.md]");
    return;
  }
  if (!args.input) {
    const rawPath = "data/private/figma-comments.jsonl";
    await exportComments([
      ...(args.team ? ["--team", args.team] : args.files.flatMap((file) => ["--file", file])),
      ...(args.since ? ["--since", args.since] : []),
      ...(args.until ? ["--until", args.until] : []),
      "--out", rawPath,
    ]);
    args.input = rawPath;
  }
  const raw = filterDates(await loadJsonLines(resolve(args.input)), args.since, args.until);
  const prepared = prepareRecords(raw, { minWords: args.minWords });
  const preparedPath = "data/prepared/comment-corpus.jsonl";
  await mkdir(dirname(resolve(preparedPath)), { recursive: true });
  await writeFile(resolve(preparedPath), prepared.map((record) => JSON.stringify(record)).join("\n") + "\n", { mode: 0o600 });
  await restrictToOwner(resolve(preparedPath));
  const guidelines = args.guidelinesPath ? await readLocalText(args.guidelinesPath, "Guidelines") : "";
  const themes = args.themesPath ? JSON.parse(await readLocalText(args.themesPath, "Theme configuration")) : DEFAULT_THEMES;
  if (!Array.isArray(themes) || themes.some((theme) => !theme.name || !Array.isArray(theme.keywords))) {
    throw new Error("Theme file must be a JSON array of {name, keywords} objects");
  }
  const summary = buildSummary(prepared, { themes, guidelines, granularity: args.granularity });
  const htmlPath = resolve(args.out);
  const jsonPath = resolve(args.json);
  await mkdir(dirname(htmlPath), { recursive: true });
  await mkdir(dirname(jsonPath), { recursive: true });
  await writeFile(htmlPath, renderHtml(summary), { mode: 0o600 });
  await restrictToOwner(htmlPath);
  await writeFile(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
  await restrictToOwner(jsonPath);
  console.log(`Analyzed ${amount(summary.totals.comments)} comments; wrote ${htmlPath} and ${jsonPath}.`);
  console.log(`Next steps: open ${htmlPath}; review possible guideline gaps with the team; then run /build-team-profile ${resolve(preparedPath)} to draft candidate standards for owner approval.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(`[comment report] ${error.message}`); process.exitCode = 1; });
}
