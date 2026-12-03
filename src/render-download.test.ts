import test from "node:test";
import assert from "node:assert/strict";
import { downloadRenderImages, MAX_SCREENSHOT_IMAGES, RENDER_CONCURRENCY } from "./render-download.js";

test("40 screenshots complete in order with no more than four concurrent downloads", async () => {
  const ids = Array.from({ length: MAX_SCREENSHOT_IMAGES }, (_, i) => String(i));
  let active = 0, peak = 0;
  const fetchImpl: typeof fetch = async (_url, options) => {
    assert.equal(options?.redirect, "manual");
    assert.ok(options?.signal);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return new Response(new Uint8Array([1, 2, 3]));
  };
  const result = await downloadRenderImages(ids, Object.fromEntries(ids.map(id => [id, `https://renders.invalid/${id}`])), { fetchImpl });
  assert.deepEqual(result.map(item => item.id), ids);
  assert.ok(result.every(item => item.data === "AQID"));
  assert.equal(peak, RENDER_CONCURRENCY);
  await assert.rejects(downloadRenderImages([...ids, "extra"], {}, { fetchImpl }), /at most 40/);
});

test("chunked responses cannot exceed the per-image byte limit", async () => {
  let canceled = false;
  const result = await downloadRenderImages(["large"], { large: "https://renders.invalid/large" }, {
    maxImageBytes: 4,
    fetchImpl: async () => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); },
      cancel() { canceled = true; },
    })),
  });
  assert.equal(result[0].data, null);
  assert.match(result[0].error!, /byte limit/);
  assert.equal(canceled, true);
});

test("concurrent downloads share one batch byte budget", async () => {
  const ids = ["one", "two", "three"];
  const result = await downloadRenderImages(ids, Object.fromEntries(ids.map(id => [id, `https://renders.invalid/${id}`])), {
    maxTotalBytes: 5,
    fetchImpl: async () => new Response(new Uint8Array([1, 2, 3])),
  });
  const bytes = result.reduce((sum, item) => sum + (item.data ? Buffer.from(item.data, "base64").length : 0), 0);
  assert.ok(bytes <= 5);
  assert.equal(result.filter(item => item.data).length, 1);
});

test("oversized announced bodies and excessive redirects are rejected", async () => {
  const oversized = await downloadRenderImages(["large"], { large: "https://renders.invalid/large" }, {
    maxImageBytes: 4,
    fetchImpl: async () => new Response("12345", { headers: { "content-length": "5" } }),
  });
  assert.match(oversized[0].error!, /byte limit/);
  let calls = 0;
  const loop = await downloadRenderImages(["loop"], { loop: "https://renders.invalid/loop" }, {
    fetchImpl: async () => { calls++; return new Response(null, { status: 302, headers: { location: "/loop" } }); },
  });
  assert.equal(calls, 4);
  assert.match(loop[0].error!, /three redirects/);
});
