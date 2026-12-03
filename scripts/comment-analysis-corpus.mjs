import { createHash } from "node:crypto";
import { z } from "zod";
import { createEvidenceTools } from "./comment-analysis-evidence.mjs";
export { REPORT_SCHEMA } from "./comment-analysis-evidence.mjs";

const text = { type: "string" };
const object = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

const preparedSchema = z.object({
  record: z.string().regex(/^record-[a-f0-9]{10}$/),
  reviewer: z.string().regex(/^reviewer-[a-f0-9]{10}$/),
  file: z.string().regex(/^file-[a-f0-9]{10}$/),
  thread: z.string().regex(/^thread-[a-f0-9]{10}$/).nullable(),
  createdMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable(),
  resolved: z.boolean(), reactions: z.number().finite().nonnegative(), message: z.string().trim().min(1).max(16000),
}).strict();

export function validatePrepared(records) {
  if (!Array.isArray(records) || !records.length) throw new Error("The prepared corpus is empty");
  const result = records.map((record, index) => {
    const parsed = preparedSchema.safeParse(record);
    if (!parsed.success) throw new Error(`Record ${index + 1} is not a prepared comment; run scripts/prepare-comment-corpus.mjs and inspect its output first`);
    return parsed.data;
  });
  if (new Set(result.map((r) => r.record)).size !== result.length) throw new Error("Duplicate prepared record IDs; deduplicate the source before preparing it");
  return result;
}

export function statistics(records) {
  const months = {};
  for (const record of records) {
    const month = record.createdMonth ?? "undated";
    months[month] = (months[month] ?? 0) + 1;
  }
  return {
    comments: records.length,
    distinctMessages: new Set(records.map((r) => r.message.toLocaleLowerCase().replace(/\s+/g, " ").trim())).size,
    distinctReviewerPseudonyms: new Set(records.map((r) => r.reviewer)).size,
    files: new Set(records.map((r) => r.file)).size,
    threads: new Set(records.map((r) => r.thread).filter(Boolean)).size,
    resolvedComments: records.filter((r) => r.resolved).length,
    byMonth: Object.fromEntries(Object.entries(months).sort(([a], [b]) => a.localeCompare(b))),
  };
}

export function createCorpusTools(input) {
  const records = validatePrepared(input);
  const byId = new Map(records.map((record) => [record.record, record]));
  const seen = new Set();
  const evidence = createEvidenceTools({ records, seen, statistics });
  const audit = [];
  const paging = { offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 40 } };
  const query = { type: ["string", "null"], maxLength: 200 };
  const month = { type: ["string", "null"], description: "YYYY-MM or undated; null means any month" };
  const definitions = [
    { name: "corpus_overview", description: "Exact corpus inventory and current delivery coverage; no predefined themes.", parameters: object({}) },
    { name: "read_comments", description: "Read a bounded page. Optional query is a literal, case-insensitive substring, NOT a semantic classification. Page through different months to investigate coverage and negative cases.", parameters: object({ ...paging, query, month }) },
    { name: "read_thread", description: "Read comments sharing a pseudonymous thread ID; reply ordering within a month is unknown.", parameters: object({ ...paging, thread: text }) },
    { name: "measure", description: "Compute exploration/context counts only, never a finding measurement. Supply observed recordIds or a literal query (empty string selects all). Query counts are lexical matches, not semantic prevalence. Use measure_finding for findings.", parameters: object({ recordIds: { type: ["array", "null"], items: text, maxItems: 10000 }, query, month }) },
    ...evidence.definitions,
  ];
  function coverage() {
    return { totalComments: records.length, inspectedComments: seen.size, deliveredPercent: Math.round(seen.size / records.length * 1000) / 10, complete: seen.size === records.length, unseenByMonth: statistics(records.filter((r) => !seen.has(r.record))).byMonth };
  }
  function matches(args) {
    if (args.query !== null && (typeof args.query !== "string" || args.query.length > 200)) throw new Error("query must be a string up to 200 characters, or null");
    if (args.month !== null && args.month !== "undated" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(args.month ?? "")) throw new Error("month must be YYYY-MM, undated, or null");
    return records.filter((r) => (args.query === null || r.message.toLocaleLowerCase().includes(args.query.toLocaleLowerCase())) && (args.month === null || (r.createdMonth ?? "undated") === args.month));
  }
  function page(rows, { offset, limit }) {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 40) throw new Error("Use offset >= 0 and limit 1–40");
    const selected = [];
    let bytes = 0;
    for (const record of rows.slice(offset, offset + limit)) {
      const size = Buffer.byteLength(JSON.stringify(record));
      if (selected.length && bytes + size > 24000) break;
      selected.push(record); bytes += size; seen.add(record.record);
    }
    return { records: selected.map(evidence.decorate), totalMatches: rows.length, nextOffset: offset + selected.length < rows.length ? offset + selected.length : null, coverage: coverage() };
  }
  function execute(name, args) {
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be an object");
    let result;
    if (name === "corpus_overview") result = { ...statistics(records), coverage: coverage() };
    else if (name === "read_comments") result = page(matches(args), args);
    else if (name === "read_thread") {
      if (typeof args.thread !== "string" || !records.some((r) => r.thread === args.thread && seen.has(r.record))) throw new Error("Read a comment from this thread first");
      result = page(records.filter((r) => r.thread === args.thread), args);
    } else if (name === "measure") {
      if ((args.recordIds === null) === (args.query === null)) throw new Error("Choose exactly one of recordIds or query");
      let selected;
      if (args.recordIds !== null) {
        if (!Array.isArray(args.recordIds) || args.recordIds.length > 10000 || args.recordIds.some((id) => !seen.has(id))) throw new Error("recordIds must contain at most 10000 observed IDs");
        if (args.month !== null) throw new Error("A recordIds selection cannot also filter by month");
        selected = [...new Set(args.recordIds)].map((id) => byId.get(id));
      } else selected = matches(args);
      result = evidence.rememberContext(args, selected);
    } else result = evidence.execute(name, args);
    // Keep queries and delivery IDs for reproducibility, without duplicating text.
    audit.push({ tool: name, arguments: structuredClone(args), ...(result.records ? { deliveredIds: result.records.map((r) => r.record) } : { result: structuredClone(result) }) });
    return result;
  }
  function acceptReport(value) {
    return { ...evidence.acceptReport(value), coverage: coverage() };
  }
  return { definitions, execute, acceptReport, reviewPacket: evidence.reviewPacket, resolveRef: evidence.resolveRef, coverage, audit, inventory: statistics(records), fingerprint: createHash("sha256").update(JSON.stringify(records)).digest("hex") };
}
