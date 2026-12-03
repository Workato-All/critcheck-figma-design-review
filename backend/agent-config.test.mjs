import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { FIGMA_READ_TOOLS, authorizeHeadlessTool, headlessPermissionOptions } from "./agent-config.mjs";

test("available built-ins preserve review capabilities without exposing shell or write tools", () => {
  const options = headlessPermissionOptions();
  assert.deepEqual(options.tools, ["Read", "Glob", "Grep", "Skill", "Task", "Agent"]);
  assert.deepEqual(options.allowedTools, [], "availability never bypasses the permission callback");
  for (const tool of ["Bash", "Write", "Edit", "WebFetch", "WebSearch"]) assert.ok(!options.tools.includes(tool));
  assert.ok(options.disallowedTools.includes("Bash"));
});

test("focused runs deny subagents at availability and execution boundaries", async () => {
  const focused = headlessPermissionOptions({ disallowSubagents: true });
  const normal = headlessPermissionOptions();
  for (const tool of ["Task", "Agent"]) {
    assert.ok(!focused.tools.includes(tool));
    assert.equal((await focused.canUseTool(tool, { run_in_background: false })).behavior, "deny");
    const allowed = await normal.canUseTool(tool, {});
    assert.equal(allowed.behavior, "allow");
    assert.equal(allowed.updatedInput.run_in_background, false);
  }
});

test("a server prefix cannot authorize a new destructive or unreviewed MCP tool", async () => {
  for (const name of ["figma_delete_file", "figma_publish", "figma_post_comments", "figma_read_page_extra"]) {
    assert.equal((await authorizeHeadlessTool(`mcp__figma-critique__${name}`, {})).behavior, "deny", name);
  }
  for (const name of ["Bash", "Write", "Edit", "mcp__other__figma_read_page"]) {
    assert.equal((await authorizeHeadlessTool(name, {})).behavior, "deny", name);
  }
});

test("all current read tools remain usable in review and Ask; only review can stage", async () => {
  for (const readOnly of [false, true]) {
    assert.equal(headlessPermissionOptions({ readOnly }).disallowedTools.includes("mcp__figma-critique__figma_stage_annotations"), readOnly);
    for (const name of FIGMA_READ_TOOLS) {
      assert.equal((await authorizeHeadlessTool(`mcp__figma-critique__${name}`, {}, { readOnly })).behavior, "allow", name);
    }
    assert.equal((await authorizeHeadlessTool("mcp__figma-critique__figma_stage_annotations", {}, { readOnly })).behavior, readOnly ? "deny" : "allow");
  }
});

test("every registered MCP capability requires an explicit authorization classification", async () => {
  const source = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
  const registered = [...source.matchAll(/server\.tool\(\s*"([^"]+)"/g)].map(match => match[1]);
  assert.ok(registered.length > 0);
  assert.deepEqual(registered.sort(), [...FIGMA_READ_TOOLS, "figma_stage_annotations"].sort(),
    "Review the authorization class when adding a server tool; existing capabilities must stay covered");
});
