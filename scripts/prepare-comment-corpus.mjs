#!/usr/bin/env node

import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { restrictToOwner } from "../backend/private-file.mjs";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";

function parseArgs(argv) {
  let input;
  let output = "data/prepared/comments.jsonl";
  let minWords = 4;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--input") input = argv[++i];
    else if (arg === "--out") output = argv[++i];
    else if (arg === "--min-words") minWords = Number(argv[++i]);
    else if (arg === "--help" || arg === "-h") return { help: true };
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(minWords) || minWords < 1) throw new Error("--min-words must be a positive integer");
  return { input, output, minWords };
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field || row.length) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows.shift().map((header) => header.trim());
  return rows
    .filter((cells) => cells.some(Boolean))
    .map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""])));
}

function first(record, names) {
  for (const name of names) {
    if (record[name] !== undefined && record[name] !== null && String(record[name]).trim()) {
      return record[name];
    }
  }
  return undefined;
}

export function redactText(value) {
  return String(value ?? "")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(?:figd_|sk-|ghp_|xox[baprs]-)[A-Za-z0-9_-]{8,}\b/g, "[secret]")
    .replace(/\b[A-Z][A-Z0-9]+-\d{2,}\b/g, "[ticket]")
    .replace(/\b\+?\d[\d\s().-]{8,}\d\b/g, "[phone]")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function prepareRecords(records, { minWords = 4, salt = randomBytes(32).toString("hex") } = {}) {
  const pseudonym = (value, prefix) => {
    const digest = createHash("sha256").update(`${salt}:${String(value ?? "unknown")}`).digest("hex");
    return `${prefix}-${digest.slice(0, 10)}`;
  };

  const prepared = [];
  for (const record of records) {
    const message = redactText(first(record, ["message", "comment", "text", "body", "characters"]));
    if (!message || message.split(/\s+/).filter(Boolean).length < minWords) continue;
    const author = record.user ?? record.author ?? {};
    const authorKey = typeof author === "object"
      ? first(author, ["id", "handle", "email", "name"])
      : author;
    const fileKey = first(record, ["fileKey", "file_key", "file", "document"]);
    const recordId = first(record, ["id", "comment_id", "commentId"]);
    const createdAt = first(record, ["created_at", "createdAt", "timestamp", "date"]);
    const recordKey = recordId ?? `${fileKey ?? "file"}:${createdAt ?? "date"}:${message}`;
    const parent = first(record, ["parent_id", "parentId", "thread_id", "threadId"]) ?? recordKey;
    const resolvedAt = first(record, ["resolved_at", "resolvedAt"]);
    const reactions = Array.isArray(record.reactions)
      ? record.reactions.length
      : Number(first(record, ["reaction_count", "reactions_count"]) ?? 0) || 0;

    prepared.push({
      record: pseudonym(recordKey, "record"),
      reviewer: pseudonym(authorKey, "reviewer"),
      file: pseudonym(fileKey, "file"),
      thread: parent ? pseudonym(parent, "thread") : null,
      createdMonth: createdAt && Number.isFinite(new Date(createdAt).getTime())
        ? new Date(createdAt).toISOString().slice(0, 7)
        : null,
      resolved: Boolean(resolvedAt || record.resolved === true || record.resolved === "true"),
      reactions,
      message,
    });
  }
  return prepared;
}

async function loadRecords(path) {
  const text = await readFile(path, "utf8");
  if (extname(path).toLowerCase() === ".csv") return parseCsv(text);
  if (extname(path).toLowerCase() === ".json") {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value : value.comments ?? [];
  }
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    console.error("Usage: node scripts/prepare-comment-corpus.mjs --input <jsonl|json|csv> [--out data/prepared/comments.jsonl]");
    return;
  }
  if (!args.input) throw new Error("--input is required");
  const records = await loadRecords(resolve(args.input));
  const prepared = prepareRecords(records, { minWords: args.minWords });
  const output = resolve(args.output);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, prepared.map((record) => JSON.stringify(record)).join("\n") + "\n", {
    mode: 0o600,
  });
  await restrictToOwner(output);
  console.error(`[prepare] ${records.length} input records → ${prepared.length} prepared records`);
  console.error(`[prepare] wrote ${output}; review it before model-assisted analysis`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[prepare] ${error.message}`);
    process.exitCode = 1;
  });
}
