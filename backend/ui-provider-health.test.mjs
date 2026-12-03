import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../figma-plugin/ui.html", import.meta.url), "utf8");
const source = html.slice(html.indexOf("function checkHealth()"), html.indexOf("function renderOAuthStatus("));

async function connection(health) {
  const messages = [], panels = [];
  const context = {
    api: async () => health, setConn: (ok, text) => messages.push({ ok, text }),
    renderOAuthStatus() {}, state: { fileKey: "SampleFile" }, oauthRefresh: { active: false },
    showPanel: panel => panels.push(panel),
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  await context.checkHealth();
  return { ...messages.at(-1), panels };
}

test("OpenAI can be Ready without an Anthropic key", async () => {
  const status = await connection({ provider: "openai", hasKeys: { openai: true, anthropic: false, oauth: true }, providerConfig: { budgetPricingConfigured: true }, oauth: { connected: true } });
  assert.equal(status.ok, true);
  assert.equal(status.text, "Ready");
});

test("OpenAI setup names the missing key and prices", async () => {
  const status = await connection({ provider: "openai", hasKeys: { openai: false, anthropic: true, oauth: true }, providerConfig: { budgetPricingConfigured: false }, oauth: { connected: true } });
  assert.equal(status.ok, false);
  assert.match(status.text, /OPENAI_API_KEY/);
  assert.match(status.text, /OpenAI model token prices/);
  assert.doesNotMatch(status.text, /ANTHROPIC_API_KEY/);
  assert.deepEqual(status.panels, ["settings"]);
});

test("missing prices prevent Ready even with an OpenAI key", async () => {
  const status = await connection({ provider: "openai", hasKeys: { openai: true, oauth: true }, providerConfig: { budgetPricingConfigured: false }, oauth: { connected: true } });
  assert.equal(status.ok, false);
  assert.match(status.text, /token prices/);
});

test("Claude and older backends need no OpenAI key or prices", async () => {
  for (const provider of ["anthropic", undefined]) {
    const status = await connection({ provider, hasKeys: { anthropic: true, openai: false, oauth: true }, oauth: { connected: true } });
    assert.equal(status.ok, true);
  }
});

test("a configured provider still needs a Figma connection", async () => {
  const status = await connection({ provider: "openai", hasKeys: { openai: true, oauth: true }, providerConfig: { budgetPricingConfigured: true }, oauth: { connected: false } });
  assert.equal(status.ok, false);
  assert.match(status.text, /connect Figma OAuth/);
});

test("completed partial reviews keep their evidence limitation visible, including with no findings", () => {
  const start = html.indexOf("function completedRunLabel(");
  const end = html.indexOf("function finishRun(", start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(html.slice(start, end), context);
  assert.match(context.completedRunLabel({ partial: true }, false, "Copy check", true), /limited visual evidence.*adding findings/);
  assert.match(context.completedRunLabel({ partial: true }, false, "Copy check", false), /limited visual evidence/);
  assert.match(context.completedRunLabel({ partial: true }, true, "", false), /visual evidence limited/);
  assert.equal(context.completedRunLabel({}, false, "Copy check", false), "Copy check finished");
});
