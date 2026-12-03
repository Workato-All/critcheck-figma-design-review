import test from "node:test";
import assert from "node:assert/strict";

import { prepareRecords, redactText } from "./prepare-comment-corpus.mjs";
import { listTeamFileKeys, parseArgs, parseFileKey } from "./export-figma-comments.mjs";
import { filterDates } from "./comment-dates.mjs";

test("parseFileKey accepts supported Figma links and safe raw keys", () => {
  assert.equal(parseFileKey("ABC_123"), "ABC_123");
  assert.equal(parseFileKey("https://www.figma.com/design/FILE123/Example?node-id=1-2"), "FILE123");
  assert.equal(
    parseFileKey("https://www.figma.com/design/MAIN/Example/branch/BRANCH/Example"),
    "BRANCH",
  );
  assert.throws(() => parseFileKey("https://example.com/design/FILE/Example"));
  assert.throws(() => parseFileKey("https://user:pass@figma.com/design/FILE/Example"));
});

test("parseArgs supports an inclusive since and exclusive until range", () => {
  assert.deepEqual(
    parseArgs(["--file", "FILE123", "--since", "2026-09-01", "--until", "2026-11-13"]),
    {
      files: ["FILE123"],
      out: "data/private/figma-comments.jsonl",
      since: "2026-09-01",
      until: "2026-11-13",
    },
  );
  assert.throws(() => parseArgs(["--file", "FILE123", "--since", "not-a-date"]));
  assert.throws(() => parseArgs(["--file", "FILE123", "--since", "2026-11-13", "--until", "2026-09-01"]));
});

test("export date validation rejects missing, non-ISO and impossible boundaries", () => {
  for (const value of ["", "9", "2026-02-30", "2025-02-29", "2026-13-01", "2026-01-01T24:00:00Z", "2026-01-01T00:00:00", "2026-01-01T00:00:00+24:00"]) {
    assert.throws(() => parseArgs(["--file", "FILE123", "--since", value]), undefined, value);
  }
  for (const option of ["--since", "--until"]) {
    assert.throws(() => parseArgs(["--file", "FILE123", option]), /requires a value/);
    assert.throws(() => parseArgs(["--file", "FILE123", option, "--out", "example.jsonl"]), /requires a value/);
  }
  assert.throws(() => parseArgs(["--file", "FILE123", "--since", "2026-01-01", "--until", "2026-01-01"]));
  assert.equal(parseArgs(["--file", "FILE123", "--since", "2024-02-29T12:00:00+08:00"]).since, "2024-02-29T12:00:00+08:00");
});

test("date selection honors timezone-equivalent boundaries and preserves undated unfiltered records", () => {
  const rows = [{ created_at: "2026-03-31T15:59:59Z" }, { created_at: "2026-03-31T16:00:00Z" }, { created_at: "2026-04-01T00:00:00Z" }, {}];
  assert.deepEqual(filterDates(rows, "2026-04-01T00:00:00+08:00", "2026-04-01T00:00:00Z"), [rows[1]]);
  assert.equal(filterDates(rows), rows);
});

test("team file listing traverses nested folders using only the Figma API", async () => {
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (value) => {
    const url = new URL(String(value));
    seen.push(url.hostname);
    assert.equal(url.hostname, "api.figma.com");
    if (url.pathname === "/v2/teams/123/folders") return Response.json({ folders: [{ id: "root" }] });
    if (url.pathname === "/v2/folders/root/files") return Response.json({ files: [{ key: "FILE_A" }] });
    if (url.pathname === "/v2/folders/root/folders") return Response.json({ folders: [{ id: "nested" }] });
    if (url.pathname === "/v2/folders/nested/files") return Response.json({ files: [{ key: "FILE_B" }] });
    if (url.pathname === "/v2/folders/nested/folders") return Response.json({ folders: [] });
    throw new Error(`Unexpected fixture path: ${url.pathname}`);
  };
  try {
    assert.deepEqual(await listTeamFileKeys("123", "synthetic-token"), ["FILE_A", "FILE_B"]);
    assert.ok(seen.length >= 5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("redactText removes common identity, link, ticket, and token patterns", () => {
  const result = redactText(
    "Ask jane@example.com about ABC-123 at https://private.example/x using figd_1234567890",
  );
  assert.equal(result, "Ask [email] about [ticket] at [url] using [secret]");
});

test("prepareRecords pseudonymizes metadata and filters low-signal comments", () => {
  const result = prepareRecords(
    [
      {
        fileKey: "PRIVATE_FILE",
        id: "10",
        user: { id: "person-1", handle: "Jane" },
        message: "Can we explain what happens after the import fails?",
        created_at: "2026-01-01T00:00:00Z",
      },
      { fileKey: "PRIVATE_FILE", user: { id: "person-2" }, message: "LGTM" },
    ],
    { minWords: 4, salt: "test" },
  );
  assert.equal(result.length, 1);
  assert.match(result[0].reviewer, /^reviewer-[a-f0-9]{10}$/);
  assert.match(result[0].file, /^file-[a-f0-9]{10}$/);
  assert.match(result[0].record, /^record-[a-f0-9]{10}$/);
  assert.equal(result[0].createdMonth, "2026-01");
  assert.ok(!JSON.stringify(result).includes("person-1"));
  assert.ok(!JSON.stringify(result).includes("PRIVATE_FILE"));
});
