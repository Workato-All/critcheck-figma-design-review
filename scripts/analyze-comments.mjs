#!/usr/bin/env node
import { readFile, stat, mkdir, writeFile, rename, rm } from "node:fs/promises";
import { restrictToOwner } from "../backend/private-file.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { config as loadDotenv } from "dotenv";
import { optionValue } from "./comment-dates.mjs";
import { createCorpusTools } from "./comment-analysis-corpus.mjs";
import { analysisOutputLimit, analysisReasoningEffort, createModelTurn, providerConfiguration, renderAnalysis, runAnalysis } from "./comment-analysis-agent.mjs";

loadDotenv({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../.env") });

export function parseAnalysisArgs(argv) {
  const args = { out: "data/reports/comment-analysis", maxTurns: 24 };
  const options = new Map([["--input", "input"], ["--context", "context"], ["--provider", "provider"], ["--model", "model"], ["--out", "out"], ["--max-turns", "maxTurns"]]);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (options.has(arg)) args[options.get(arg)] = optionValue(argv, i++);
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--allow-model-data") args.allowModelData = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (args.help) return args;
  if (!args.input) throw new Error("--input must name an inspected prepared JSONL corpus");
  args.maxTurns = Number(args.maxTurns);
  if (!Number.isInteger(args.maxTurns) || args.maxTurns < 1 || args.maxTurns > 100) throw new Error("--max-turns must be an integer from 1 to 100");
  if (!args.dryRun && !args.allowModelData) throw new Error("Inspect the prepared corpus, then explicitly authorize sending it to the selected provider with --allow-model-data; --dry-run stays local");
  if (args.provider && !["openai", "anthropic"].includes(args.provider)) throw new Error("--provider must be openai or anthropic");
  for (const suffix of [".md", ".json", ".plan.json", ".incomplete.json"]) {
    if ([args.input, args.context].filter(Boolean).some((p) => resolve(p) === resolve(args.out + suffix))) throw new Error("Output paths must not overwrite the input corpus or context");
  }
  return args;
}

async function localText(path, maxBytes, label) {
  const absolute = resolve(path);
  try {
    if ((await stat(absolute)).size > maxBytes) throw new Error(`${label} exceeds ${maxBytes} bytes; use a smaller selection`);
    return await readFile(absolute, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`${label} file not found: ${path}`);
    throw error;
  }
}

export async function writePrivate(path, content) {
  const absolute = resolve(path);
  await mkdir(dirname(absolute), { recursive: true });
  const temporary = `${absolute}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
    await restrictToOwner(temporary);
    await rename(temporary, absolute);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function main(argv = process.argv.slice(2), { env = process.env, fetchImpl = globalThis.fetch, log = console.log } = {}) {
  const args = parseAnalysisArgs(argv);
  if (args.help) {
    log("Usage: npm run comments:analyze -- --input prepared.jsonl --dry-run [--out data/reports/comment-analysis]\n       npm run comments:analyze -- --input prepared.jsonl --provider openai|anthropic --model <model ID> --allow-model-data [--context priorities.md] [--max-turns 24] [--out <prefix>]\nThe model sees prepared comment text. No network request occurs without --allow-model-data. No profile or Figma content is changed.");
    return;
  }
  const source = await localText(args.input, 64 * 1024 * 1024, "Prepared corpus");
  const rows = [];
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { throw new Error(`Invalid JSONL in prepared corpus at line ${index + 1}`); }
  }
  const corpus = createCorpusTools(rows);
  const context = args.context ? await localText(args.context, 16000, "Stakeholder context") : "";
  const plan = { schemaVersion: 2, status: "local-preflight", fingerprint: corpus.fingerprint, inventory: corpus.inventory, provider: args.provider ?? env.COMMENT_ANALYSIS_PROVIDER ?? env.REVIEW_PROVIDER ?? "anthropic", model: args.model ?? env.COMMENT_ANALYSIS_MODEL ?? "not selected", maxTurns: args.maxTurns, maxToolCalls: 128, maxSemanticReviews: 3, maxInvalidSubmissions: 3, maxFindingScopeRecords: 120, maxSemanticReviewSourceRecords: 120, maxOutputTokensPerTurn: 6000, tools: corpus.definitions.map((r) => r.name), contextCharacters: context.length, dataNotice: "Authorized runs send prepared text and pseudonymous metadata to the selected model provider. Preparation is not guaranteed anonymity. Provider retention policies still apply." };
  plan.reasoningEffort = analysisReasoningEffort(plan.provider, plan.model, env);
  plan.maxOutputTokensPerTurn = analysisOutputLimit(plan.reasoningEffort);
  plan.maxRequestMilliseconds = plan.maxOutputTokensPerTurn > 6000 ? 120000 : 60000;
  await writePrivate(`${args.out}.plan.json`, `${JSON.stringify(plan, null, 2)}\n`);
  if (args.dryRun) {
    log(`Local preflight: ${rows.length} prepared comments; no model request. Plan: ${resolve(args.out + ".plan.json")}`);
    return plan;
  }
  const config = providerConfiguration(args, env);
  try {
    log(`Analysis provider ${config.provider}; model ${config.model}; reasoning effort ${config.reasoningEffort ?? "provider default"}`);
    const report = await runAnalysis(rows, { turn: createModelTurn(config, { fetchImpl }), reviewTurn: (args) => createModelTurn(config, { fetchImpl })(args), context, maxTurns: args.maxTurns, onProgress: log });
    const result = { ...report, provider: config.provider, model: config.model, reasoningEffort: config.reasoningEffort, generatedAt: new Date().toISOString() };
    await writePrivate(`${args.out}.json`, `${JSON.stringify(result, null, 2)}\n`);
    await writePrivate(`${args.out}.md`, renderAnalysis(result));
    // A successful rerun supersedes a previous incomplete audit at this prefix.
    await rm(resolve(`${args.out}.incomplete.json`), { force: true });
    log(`Draft analysis: ${resolve(args.out + ".md")}; evidence audit: ${resolve(args.out + ".json")}; coverage ${report.coverage.inspectedComments}/${rows.length}. Owner review required.`);
    return result;
  } catch (error) {
    if (error.analysis) {
      await writePrivate(`${args.out}.incomplete.json`, `${JSON.stringify({ ...error.analysis, provider: config.provider, model: config.model, reasoningEffort: config.reasoningEffort, reason: error.message }, null, 2)}\n`);
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(`[comment analysis] ${error.message}`); process.exitCode = 1; });
}
