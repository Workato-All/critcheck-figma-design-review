import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { openAIProviderConfig, runOpenAIReview } from "./providers/openai.mjs";
import { solidPng } from "./fixtures/solid-png.mjs";
import { REVIEW_INSTRUCTIONS } from "./review-policy.mjs";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const config = { apiKey: "test-key", model: "test-model", baseUrl: "https://provider.invalid/v1", price: { input: 2, output: 8 } };
const options = () => ({
  repoRoot, mcpServer: fileURLToPath(new URL("./fixtures/openai-mcp.mjs", import.meta.url)),
  figmaAccessToken: "test-figma-token", reviewFileKey: "ReviewedFile", prompt: "Review the sample checkout", maxBudgetUsd: 1,
  abortController: new AbortController(), fileAccess: { repoRoot }, activeChecks: ["copy_check"],
});
const done = (overrides = {}) => ({
  id: "resp_test", model: "test-model", status: "completed", usage: { input_tokens: 100, output_tokens: 20 },
  output: [{ type: "message", content: [{ type: "output_text", text: "Review complete." }] }], ...overrides,
});
const call = (name, args = {}, id = "call_test") => ({ type: "function_call", name, call_id: id, arguments: JSON.stringify(args) });
function api(t, replies) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, ...init, body: JSON.parse(init.body) });
    const body = requests.at(-1).body;
    assert.equal(body.store, false, "reviews must not require provider-side storage");
    assert.equal("previous_response_id" in body, false, "ZDR forbids stored-response continuation");
    assert.ok(body.include.includes("reasoning.encrypted_content"));
    assert.ok(body.instructions.includes(REVIEW_INSTRUCTIONS), "application trust instructions apply on every turn and resume");
    assert.ok(replies.length, "unexpected extra API request");
    const reply = replies.shift();
    return reply instanceof Response ? reply : Response.json(reply);
  });
  return requests;
}

test("OpenAI configuration requires valid token prices and keeps endpoint overrides", () => {
  assert.equal(openAIProviderConfig({}).model, "gpt-5.3-codex");
  assert.equal(openAIProviderConfig({}).price, null);
  for (const input of ["", "-1", "NaN", "Infinity"]) {
    assert.equal(openAIProviderConfig({ OPENAI_INPUT_PRICE_PER_1M: input, OPENAI_OUTPUT_PRICE_PER_1M: "8" }).price, null);
  }
  assert.equal(openAIProviderConfig({ OPENAI_INPUT_PRICE_PER_1M: "2", OPENAI_OUTPUT_PRICE_PER_1M: "0" }).price, null);
  const value = openAIProviderConfig({ OPENAI_MODEL: "chosen-model", OPENAI_BASE_URL: "https://gateway.invalid/v1///", OPENAI_INPUT_PRICE_PER_1M: "0", OPENAI_OUTPUT_PRICE_PER_1M: "8" });
  assert.equal(value.model, "chosen-model");
  assert.equal(value.baseUrl, "https://gateway.invalid/v1");
  assert.deepEqual(value.price, { input: 0, output: 8 });
});

test("missing credentials, prices, and invalid budgets fail before any API request", async (t) => {
  const requests = api(t, []);
  await assert.rejects(runOpenAIReview({}, options(), { ...config, apiKey: "" }), /OPENAI_API_KEY/);
  await assert.rejects(runOpenAIReview({}, options(), { ...config, price: null }), /OPENAI_INPUT_PRICE_PER_1M/);
  for (const maxBudgetUsd of [undefined, NaN, Infinity, 0, -1]) {
    await assert.rejects(runOpenAIReview({}, { ...options(), maxBudgetUsd }, config), /review budget/);
  }
  assert.equal(requests.length, 0);
});

test("a review reports its answer, session, model, and estimated spend", async (t) => {
  const requests = api(t, [done()]);
  const usage = [], models = [], sessions = [];
  const result = await runOpenAIReview({}, { ...options(), onUsage: value => usage.push(value), onModel: value => models.push(value), onSessionId: value => sessions.push(value) }, config);
  assert.equal(result.result, "Review complete.");
  assert.deepEqual(models, ["test-model"]);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0], result.sessionId);
  assert.equal(result.sessionId.provider, "openai");
  assert.deepEqual(result.sessionId.history, [{ role: "user", content: options().prompt }, ...done().output]);
  assert.equal(usage[0].costUsd, 0.00036);
  assert.equal(requests[0].url, "https://provider.invalid/v1/responses");
  assert.equal(requests[0].headers.authorization, "Bearer test-key");
  assert.equal(requests[0].body.store, false);
  assert.ok(requests[0].body.tools.some(tool => tool.name === "figma_read_page"));
});

test("unreviewed MCP capabilities are neither advertised nor executed", async (t) => {
  const requests = api(t, [done({ output: [call("figma_delete_file")] }), done()]);
  const results = [];
  await runOpenAIReview({}, { ...options(), onToolResult: value => results.push(value) }, config);
  assert.ok(requests[0].body.tools.some(tool => tool.name === "figma_read_page"));
  assert.equal(requests[0].body.tools.some(tool => tool.name === "figma_delete_file"), false);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /not authorized/);
  assert.ok(!JSON.stringify(requests).includes("UNEXPECTED_UNAUTHORIZED_TOOL_EXECUTION"));
});

test("Ask omits staging while preserving authorized evidence tools", async (t) => {
  const requests = api(t, [done()]);
  await runOpenAIReview({}, { ...options(), readOnly: true }, config);
  const names = requests[0].body.tools.map(tool => tool.name);
  assert.ok(names.includes("figma_read_page") && names.includes("figma_screenshot"));
  assert.ok(!names.includes("figma_stage_annotations"));
});

test("MCP reads and screenshot images reach the next model turn with call IDs", async (t) => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-parent-key-must-not-reach-mcp";
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
  const requests = api(t, [done({ id: "resp_first", output: [call("figma_read_page", { nodeIds: ["1:2"] }, "read"), call("figma_screenshot", {}, "image")] }), done()]);
  const events = [], results = [];
  await runOpenAIReview({}, { ...options(), onToolEvent: value => events.push(value), onToolResult: value => results.push(value) }, config);
  const [read, screenshot] = requests[1].body.input.filter(item => item.type === "function_call_output");
  assert.equal(requests[1].body.input[0].content, options().prompt);
  assert.deepEqual(requests[1].body.input.filter(item => item.type === "function_call").map(item => item.call_id), ["read", "image"]);
  assert.equal(read.call_id, "read");
  assert.deepEqual(JSON.parse(read.output[0].text), { page: "Sample checkout", hasFigmaToken: true, hasProviderKey: false,
    nodes: [{ id: "1:2", name: "Primary button label", type: "TEXT", characters: "Do thing" }],
  });
  assert.equal(screenshot.call_id, "image");
  assert.deepEqual(screenshot.output, [{ type: "input_image", image_url: `data:image/png;base64,${solidPng().toString("base64")}`, detail: "high" }]);
  assert.equal(events[0].server, "figma-critique");
  assert.deepEqual(results.map(result => result.ok), [true, true]);
});

test("oversized screenshots use bounded detail and keep it when replayed for follow-ups", async (t) => {
  const requests = api(t, [done({ output: [call("figma_screenshot", { largeImage: true })] }), done(), done()]);
  const initial = await runOpenAIReview({}, options(), config);
  const image = requests[1].body.input.find(item => item.type === "function_call_output").output[0];
  const png = Buffer.from(image.image_url.split(",")[1], "base64");
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  assert.equal(Math.ceil(width / 32) * Math.ceil(height / 32), 32868, "reproduce the image size in the live failure");
  assert.equal(image.detail, "high", "auto/original can exceed the 30,000-patch limit");
  await runOpenAIReview({ resumeSessionId: initial.sessionId }, { ...options(), prompt: "Explain the screenshot" }, config);
  const replayed = requests[2].body.input.find(item => item.type === "function_call_output").output[0];
  assert.deepEqual(replayed, image);
});

test("skills and referenced profile files can be read, while secrets and unknown tools are refused", async (t) => {
  const requests = api(t, [done({ output: [
    call("Skill", { skill: "copy-check" }, "skill"),
    call("Read", { file_path: "team-profile/profile.json" }, "profile"),
    call("Read", { file_path: ".env" }, "secret"),
    call("Skill", { skill: "../../.env" }, "traversal"),
    call("Bash", { command: "pwd" }, "shell"),
  ] }), done()]);
  await runOpenAIReview({}, options(), config);
  const outputs = requests[1].body.input.filter(item => item.type === "function_call_output").map(item => item.output[0].text);
  assert.match(outputs[0], /Copy/i);
  assert.doesNotThrow(() => JSON.parse(outputs[1]));
  assert.match(outputs[2], /outside those/);
  assert.match(outputs[3], /invalid skill name/);
  assert.match(outputs[4], /unsupported tool: Bash/);
});

test("shared guideline reads resolve project aliases without opening access outside the allowlist", async (t) => {
  api(t, [done({ output: [
    call("Read", { file_path: "/project/.claude/skills/critiquing-designs/references/content-copy-guidelines.md" }, "copy"),
    call("Read", { file_path: "references/conversational-ai-copy-guidelines.md" }, "ai"),
    call("Read", { file_path: "../critiquing-designs/references/critique-quality-rubric.md" }, "rubric"),
    call("Read", { file_path: "/project/team-profile/profile.json" }, "profile"),
    call("Read", { file_path: "/project/.env" }, "secret"),
    call("Read", { file_path: "/project/.claude/skills/../../.env" }, "traversal"),
    call("Read", { file_path: "/project/team-profile.local/profile.json" }, "private-profile"),
  ] }), done()]);
  const results = [];
  await runOpenAIReview({}, { ...options(), onToolResult: value => results.push(value) }, config);
  assert.deepEqual(results.map(result => result.ok), [true, true, true, true, false, false, false]);
  assert.match(results[0].output, /copy/i);
  assert.doesNotThrow(() => JSON.parse(results[3].output));
});

test("annotation staging reaches backend callbacks and enforces the active check", async (t) => {
  const annotation = { node_id: "1:2", message: "Use a clear action label", source_checks: ["copy_check"] };
  api(t, [done({ output: [call("figma_stage_annotations", { annotations: [annotation] }, "good"), call("figma_stage_annotations", { annotations: [{ ...annotation, source_checks: ["state_check"] }] }, "bad")] }), done()]);
  const results = [];
  await runOpenAIReview({}, { ...options(), onToolResult: value => results.push(value) }, config);
  assert.deepEqual(JSON.parse(results[0].output).pendingAnnotations, [annotation]);
  assert.equal(results[1].ok, false);
  assert.match(results[1].error, /only active checks/);
});

test("Ask cannot stage annotations", async (t) => {
  api(t, [done({ output: [call("figma_stage_annotations", { annotations: [] })] }), done()]);
  const results = [];
  await runOpenAIReview({}, { ...options(), readOnly: true, onToolResult: value => results.push(value) }, config);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /chat-only/);
});

const rejectedImage = () => Response.json({ error: {
  code: "invalid_image", message: "The image requires 32868 patches, exceeding the limit of 30000.",
} }, { status: 400 });

test("image rejection preserves existing staged findings and completes a visibly limited review", async (t) => {
  const annotation = { node_id: "1:2", message: "Use Continue", source_checks: ["copy_check"] };
  const requests = api(t, [
    done({ output: [call("figma_read_page", {}, "read")] }),
    done({ output: [call("figma_stage_annotations", { annotations: [annotation] }, "stage"), call("figma_screenshot", {}, "image")] }),
    rejectedImage(), done(),
  ]);
  const results = [], notices = [], gaps = [];
  const result = await runOpenAIReview({}, { ...options(), onToolResult: value => results.push(value), onNotice: value => notices.push(value), onEvidenceGap: () => gaps.push(true) }, config);
  assert.deepEqual(JSON.parse(results.find(item => item.toolUseId === "stage").output).pendingAnnotations, [annotation]);
  assert.equal(result.partial, true);
  assert.match(result.result, /^Visual evidence limited:/);
  assert.equal(notices.length, 1);
  assert.equal(gaps.length, 1);
  const retry = requests[3].body.input;
  assert.deepEqual(retry.slice(0, requests[1].body.input.length), requests[1].body.input, "accepted text evidence must stay intact");
  const output = retry.find(item => item.call_id === "image" && item.type === "function_call_output");
  assert.equal(output.output.some(item => item.type === "input_image"), false);
  assert.match(output.output[0].text, /Screenshot unavailable/);
});

test("text-supported findings can be staged after an image failure, with the gap retained in replies", async (t) => {
  const annotation = { node_id: "1:2", message: "Use Continue", source_checks: ["copy_check"] };
  const requests = api(t, [
    done({ output: [call("figma_read_page", {}, "read"), call("figma_screenshot", {}, "image")] }),
    rejectedImage(), done({ output: [call("figma_stage_annotations", { annotations: [annotation] }, "stage")] }),
    done(), done(),
  ]);
  const results = [];
  const initial = await runOpenAIReview({}, { ...options(), onToolResult: value => results.push(value) }, config);
  assert.equal(results.find(item => item.toolUseId === "stage").ok, true);
  assert.equal(requests[2].body.tools.some(tool => tool.name === "figma_screenshot"), false);
  assert.equal(requests[2].body.tools.some(tool => tool.name === "figma_stage_annotations"), true);
  assert.equal(initial.sessionId.partial, true);
  let inheritedGap = false;
  const reply = await runOpenAIReview({ resumeSessionId: initial.sessionId }, { ...options(), prompt: "Explain the finding", onEvidenceGap: () => { inheritedGap = true; } }, config);
  assert.equal(reply.partial, true);
  assert.equal(inheritedGap, true);
  assert.match(reply.result, /^Visual evidence limited:/);
});

test("failed Figma screenshot tools allow a partial text review without an API image error", async (t) => {
  const requests = api(t, [done({ output: [call("figma_screenshot", { failImage: true })] }), done()]);
  const notices = [];
  const result = await runOpenAIReview({}, { ...options(), onNotice: value => notices.push(value) }, config);
  assert.equal(result.partial, true);
  assert.equal(notices.length, 1);
  assert.equal(requests.length, 2);
});

test("image fallback preserves earlier accepted images and their encrypted reasoning prefix", async (t) => {
  const reasoning = { type: "reasoning", id: "rs_image", summary: [], encrypted_content: "test-reasoning-from-accepted-image" };
  const requests = api(t, [
    done({ output: [call("figma_screenshot", {}, "accepted-image")] }),
    done({ output: [reasoning, call("figma_screenshot", {}, "rejected-image")] }),
    rejectedImage(), done(),
  ]);
  await runOpenAIReview({}, options(), config);
  const prefix = requests[1].body.input;
  assert.deepEqual(requests[3].body.input.slice(0, prefix.length), prefix);
  assert.deepEqual(requests[3].body.input[prefix.length], reasoning);
  assert.equal(requests[3].body.input.flatMap(item => item.output || []).filter(item => item.type === "input_image").length, 1);
});

test("image fallback does not hide policy, authentication, rate-limit, or server failures", async (t) => {
  const failures = [
    [400, "content_policy_violation", "Image blocked by policy"],
    [401, "invalid_api_key", "Incorrect API key"],
    [429, "rate_limit_exceeded", "Image processing rate limit exceeded"],
    [500, "server_error", "Image processing server unavailable"],
  ];
  const requests = api(t, failures.flatMap(([status, code, message]) => [
    done({ output: [call("figma_screenshot")] }), Response.json({ error: { code, message } }, { status }),
  ]));
  for (const [, , message] of failures) {
    await assert.rejects(runOpenAIReview({}, options(), config), error => error.message === message);
  }
  assert.equal(requests.length, failures.length * 2);
});

test("ZDR reviews replay reasoning, assistant phase, tool calls, and results across turns and follow-ups", async (t) => {
  const reasoning = { type: "reasoning", id: "rs_test", summary: [], encrypted_content: "test-encrypted-reasoning" };
  const commentary = { type: "message", role: "assistant", phase: "commentary", content: [{ type: "output_text", text: "Inspecting the screen." }] };
  const firstOutput = [reasoning, commentary, call("figma_read_page", {}, "read")];
  const finalOutput = [{ type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: "Use Continue." }] }];
  const requests = api(t, [done({ output: firstOutput }), done({ output: finalOutput }), done(), done()]);
  const initial = await runOpenAIReview({}, options(), config);
  assert.deepEqual(requests[1].body.input.slice(1, 4), firstOutput);
  assert.equal(requests[1].body.input[4].type, "function_call_output");
  assert.deepEqual(initial.sessionId.history.at(-1), finalOutput[0]);

  const originalHistory = structuredClone(initial.sessionId.history);
  const followup = await runOpenAIReview({ resumeSessionId: initial.sessionId }, { ...options(), prompt: "Explain the first finding" }, config);
  assert.deepEqual(requests[2].body.input, [...originalHistory, { role: "user", content: "Explain the first finding" }]);
  assert.deepEqual(initial.sessionId.history, originalHistory, "follow-ups must not mutate the earlier job");
  await runOpenAIReview({ resumeSessionId: followup.sessionId }, { ...options(), prompt: "Suggest another label" }, config);
  assert.deepEqual(requests[3].body.input, [...followup.sessionId.history, { role: "user", content: "Suggest another label" }]);
});

test("old stored-response IDs fail locally with a fresh-check remedy", async (t) => {
  const requests = api(t, []);
  await assert.rejects(runOpenAIReview({ resumeSessionId: "resp_previous" }, options(), config), /Start a new check/);
  assert.equal(requests.length, 0);
});

test("concurrent review contexts cannot leak into one another", async (t) => {
  const requests = api(t, [done(), done(), done()]);
  const first = await runOpenAIReview({}, { ...options(), prompt: "Review file A" }, config);
  await runOpenAIReview({}, { ...options(), prompt: "Review file B" }, config);
  await runOpenAIReview({ resumeSessionId: first.sessionId }, { ...options(), prompt: "Explain A" }, config);
  assert.equal(JSON.stringify(requests[1].body.input).includes("Review file A"), false);
  assert.equal(JSON.stringify(requests[2].body.input).includes("Review file B"), false);
});

test("large local histories fail before calling the provider", async (t) => {
  const requests = api(t, []);
  await assert.rejects(runOpenAIReview({}, { ...options(), prompt: "x".repeat(32 * 1024 * 1024) }, config), /local history limit/);
  assert.equal(requests.length, 0);
});

test("job polling exposes reply availability without exposing the local transcript", async () => {
  const source = await readFile(new URL("./server.mjs", import.meta.url), "utf8");
  const start = source.indexOf("function publicJob(");
  const end = source.indexOf("\n// ----", start);
  const context = {
    queue: [], eventsSince: () => ({ events: [], eventCursor: 0 }), publicTasks: () => [],
    productBudgetForRequest: () => 1, REVIEW_PROVIDER: "openai", OPENAI_CONFIG: { model: "test-model" },
    requestModes: () => ["copy_check"],
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const job = {
    id: "job-test", status: "done", endedAt: 1, request: {}, usage: { costUsd: 0, modelUsage: {} },
    notices: [], pendingAnnotations: [], partial: true, sessionId: { provider: "openai", history: [{ role: "user", content: "private-transcript-marker" }] },
  };
  const result = context.publicJob(job);
  assert.equal(result.canReply, true);
  assert.equal(result.partial, true);
  assert.equal("sessionId" in result, false);
  assert.equal(JSON.stringify(result).includes("private-transcript-marker"), false);
});

test("API authentication errors and incomplete responses fail the review", async (t) => {
  api(t, [Response.json({ error: { message: "Incorrect API key" } }, { status: 401 }), done({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } })]);
  await assert.rejects(runOpenAIReview({}, options(), config), /Incorrect API key/);
  await assert.rejects(runOpenAIReview({}, options(), config), /max_output_tokens/);
});

test("missing usage and overspending stop before another model request", async (t) => {
  const requests = api(t, [done({ usage: {} }), done({ output: [call("figma_read_page")] })]);
  await assert.rejects(runOpenAIReview({}, options(), config), /token usage/);
  const results = [], usage = [];
  await assert.rejects(runOpenAIReview({}, { ...options(), maxBudgetUsd: 0.0001, onToolResult: value => results.push(value), onUsage: value => usage.push(value) }, config), /Estimated OpenAI spend/);
  assert.equal(requests.length, 2);
  assert.equal(results.length, 0);
  assert.equal(usage.length, 1, "the request that exceeded the estimate is still accounted for");
});

test("canceling before a review starts never calls the API", async (t) => {
  const requests = api(t, []), opts = options();
  opts.abortController.abort();
  await assert.rejects(runOpenAIReview({}, opts, config), /canceled/);
  assert.equal(requests.length, 0);
});

test("canceling an in-flight API request releases the review", async (t) => {
  const opts = options();
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    opts.abortController.abort(new Error("test canceled"));
  }));
  await assert.rejects(runOpenAIReview({}, opts, config), /test canceled/);
});

test("canceling between tool calls prevents the remaining tools from running", async (t) => {
  api(t, [done({ output: [call("figma_read_page", {}, "first"), call("figma_stage_annotations", { annotations: [] }, "second")] })]);
  const opts = options(), events = [], sessions = [];
  await assert.rejects(runOpenAIReview({}, { ...opts, onSessionId: session => sessions.push(session), onToolEvent: event => events.push(event), onToolResult: () => opts.abortController.abort() }, config), /canceled/);
  assert.deepEqual(events.map(event => event.toolUseId), ["first"]);
  assert.equal(sessions.length, 0, "incomplete tool batches must not become resumable history");
});
