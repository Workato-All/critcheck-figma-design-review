#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const code = await readFile(resolve(root, "figma-plugin/code.js"), "utf8");
const html = await readFile(resolve(root, "figma-plugin/ui.html"), "utf8");
const manifest = JSON.parse(await readFile(resolve(root, "figma-plugin/manifest.json"), "utf8"));
const inline = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
const problems = [];

try { new vm.Script(code, { filename: "figma-plugin/code.js" }); }
catch (error) { problems.push(`code.js syntax: ${error.message}`); }
try {
  if (!inline) throw new Error("inline script not found");
  new vm.Script(inline, { filename: "figma-plugin/ui.html" });
} catch (error) { problems.push(`ui.html syntax: ${error.message}`); }

const network = manifest.networkAccess ?? {};
for (const key of ["allowedDomains", "devAllowedDomains"]) {
  if ((network[key] ?? []).some((domain) => domain === "*")) {
    problems.push(`manifest ${key} must not use a wildcard`);
  }
}
if ((network.devAllowedDomains ?? []).join(",") !== "http://localhost:8787") {
  problems.push("development domain must be exactly http://localhost:8787");
}
if (manifest.id) {
  problems.push("manifest must not ship a Figma-assigned plugin id; adopters get their own");
}
// Usage events are opt-in on the backend. Nothing that reaches an external
// endpoint, and no credential, may ship in the plugin bundle.
for (const [name, text] of [["code.js", code], ["ui.html", html]]) {
  if (/\b[0-9a-f]{40,}\b/i.test(text)) problems.push(`${name} contains a long hex string that looks like a secret`);
  if (/EVENTS_TOKEN|eventsToken/.test(text)) problems.push(`${name} must not carry an events token`);
}
if (!/if \(!state\.eventsEnabled\) return;/.test(html)) {
  problems.push("usage events must stay off unless the backend reports them enabled");
}

if (problems.length) {
  console.error("Plugin check failed:\n" + problems.map((problem) => `- ${problem}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log("Plugin syntax and safety-default checks passed.");
}
