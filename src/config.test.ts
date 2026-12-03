import test from "node:test";
import assert from "node:assert/strict";
import { isExcludedLibrary, parseExcludedLibraries } from "./config.js";

test("excluded libraries are empty unless a team configures them", () => {
  assert.deepEqual(parseExcludedLibraries(undefined), []);
  assert.deepEqual(parseExcludedLibraries(""), []);
  if (!process.env.EXCLUDED_LIBRARIES) assert.equal(isExcludedLibrary("🧰 Flow Kit 2.0"), false);
});

test("excluded-library parsing trims entries and drops blanks", () => {
  assert.deepEqual(parseExcludedLibraries(" Flow Kit 2.0 , ,Spec Markers"), ["Flow Kit 2.0", "Spec Markers"]);
});

test("excluded-library match is case-insensitive substring, so emoji prefixes don't matter", async () => {
  const previous = process.env.EXCLUDED_LIBRARIES;
  try {
    // dotenv loads after imports in the MCP entry point. No module reload
    // should be needed for the configured exclusions to become effective.
    process.env.EXCLUDED_LIBRARIES = "Flow Kit 2.0";
    assert.equal(isExcludedLibrary("🧰 Flow Kit 2.0"), true);
    assert.equal(isExcludedLibrary("flow kit 2.0"), true);
    assert.equal(isExcludedLibrary("Flow Design System"), false);
  } finally {
    if (previous === undefined) delete process.env.EXCLUDED_LIBRARIES;
    else process.env.EXCLUDED_LIBRARIES = previous;
  }
});
