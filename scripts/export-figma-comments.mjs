#!/usr/bin/env node

import { mkdir, writeFile } from "node:fs/promises";
import { restrictToOwner } from "../backend/private-file.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { config as loadDotenv } from "dotenv";
import { dateRange, filterDates, optionValue } from "./comment-dates.mjs";

const API = "https://api.figma.com";
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

// Load the repository's .env without overriding variables already supplied by
// the shell. This keeps tokens out of command history while preserving the
// usual environment-variable override behavior.
loadDotenv({ path: resolve(SCRIPT_DIR, "../.env") });

function usage() {
  console.error(
    "Usage: FIGMA_TOKEN=... node scripts/export-figma-comments.mjs " +
      "(--file <Figma URL or file key> [--file ...] | --team <Figma team ID>) " +
      "[--since <ISO date>] [--until <ISO date>] " +
      "[--out data/private/comments.jsonl]",
  );
}

export function parseFileKey(value) {
  const raw = String(value ?? "").trim();
  if (/^[A-Za-z0-9_-]+$/.test(raw)) return raw;
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    !["figma.com", "www.figma.com"].includes(url.hostname.toLowerCase()) ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443")
  ) {
    throw new Error("Only HTTPS figma.com URLs are accepted");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const kind = parts[0];
  if (!["design", "file", "proto", "board"].includes(kind) || !parts[1]) {
    throw new Error("The URL does not contain a Figma file key");
  }
  const branch = parts.indexOf("branch");
  const key = branch >= 0 ? parts[branch + 1] : parts[1];
  if (!/^[A-Za-z0-9_-]+$/.test(key ?? "")) throw new Error("Invalid Figma file key");
  return key;
}

export function parseArgs(argv) {
  const files = [];
  let team;
  let out = "data/private/figma-comments.jsonl";
  let since;
  let until;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--file") { files.push(optionValue(argv, i)); i++; }
    else if (arg === "--team") { team = optionValue(argv, i++); }
    else if (arg === "--out") { out = optionValue(argv, i++); }
    else if (arg === "--since") { since = optionValue(argv, i++); }
    else if (arg === "--until") { until = optionValue(argv, i++); }
    else if (arg === "--help" || arg === "-h") return { help: true, files, team, out };
    else throw new Error(`Unknown argument: ${arg}`);
  }
  dateRange(since, until);
  if (team && !/^\d+$/.test(team)) throw new Error("--team must be a numeric Figma team ID");
  if (team && files.length) throw new Error("Use either --team or --file, not both");
  return { files: files.filter(Boolean), ...(team ? { team } : {}), out, since, until };
}

function assertFigmaApiUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.hostname !== "api.figma.com") {
    throw new Error("Refusing pagination outside https://api.figma.com");
  }
  return url.toString();
}

async function fetchJson(url, token, attempts = 4) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const response = await fetch(assertFigmaApiUrl(url), {
      headers: { "X-Figma-Token": token },
      signal: AbortSignal.timeout(60_000),
    });
    if (response.ok) return response.json();
    if ((response.status === 429 || response.status >= 500) && attempt + 1 < attempts) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 15_000)
        : Math.min(500 * 2 ** attempt, 4_000);
      await new Promise((done) => setTimeout(done, wait));
      continue;
    }
    const body = await response.text().catch(() => "");
    throw new Error(`Figma API ${response.status}: ${body.slice(0, 200)}`);
  }
  throw new Error("Figma API request failed");
}

async function readComments(fileKey, token) {
  const comments = [];
  let next = `${API}/v1/files/${encodeURIComponent(fileKey)}/comments`;
  for (let page = 0; next && page < 100; page++) {
    const payload = await fetchJson(next, token);
    comments.push(...(payload.comments ?? []));
    next = payload.pagination?.next_page ? assertFigmaApiUrl(payload.pagination.next_page) : null;
  }
  return comments;
}

async function listFolderContents(folderId, token, output, seen = new Set()) {
  if (seen.has(folderId)) return;
  seen.add(folderId);
  const base = `${API}/v2/folders/${encodeURIComponent(folderId)}`;
  const [files, folders] = await Promise.all([
    fetchJson(`${base}/files`, token),
    fetchJson(`${base}/folders`, token),
  ]);
  for (const file of files.files ?? []) if (file.key) output.add(file.key);
  for (const folder of folders.folders ?? []) {
    await listFolderContents(folder.id, token, output, seen);
  }
}

export async function listTeamFileKeys(teamId, token) {
  const payload = await fetchJson(`${API}/v2/teams/${encodeURIComponent(teamId)}/folders`, token);
  const keys = new Set();
  const seen = new Set();
  for (const folder of payload.folders ?? []) {
    await listFolderContents(folder.id, token, keys, seen);
  }
  return [...keys];
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) return usage();
  if (!args.files.length && !args.team) {
    usage();
    throw new Error("At least one --file is required");
  }
  const token = process.env.FIGMA_TOKEN;
  if (!token) {
    throw new Error(
      "FIGMA_TOKEN is missing. Copy .env.example to .env, fill in FIGMA_TOKEN, " +
        "or export FIGMA_TOKEN in your shell. Never pass it as an argument.",
    );
  }

  const records = [];
  const fileKeys = args.team ? await listTeamFileKeys(args.team, token) : args.files.map(parseFileKey);
  if (!fileKeys.length) throw new Error("No accessible Figma files were found for this selection");
  for (const [index, fileKey] of fileKeys.entries()) {
    const comments = await readComments(fileKey, token);
    const selected = filterDates(comments, args.since, args.until);
    for (const comment of selected) {
      records.push({ source: "figma-comments-api", fileKey, ...comment });
    }
    const suffix = args.since || args.until ? `, ${selected.length} in requested range` : "";
    console.error(`[export] file ${index + 1}/${fileKeys.length}: ${comments.length} comments${suffix}`);
  }

  const output = resolve(args.out);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, records.map((record) => JSON.stringify(record)).join("\n") + "\n", {
    mode: 0o600,
  });
  await restrictToOwner(output);
  console.error(`[export] wrote ${records.length} private records to ${output}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[export] ${error.message}`);
    process.exitCode = 1;
  });
}
