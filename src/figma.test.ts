import test from "node:test";
import assert from "node:assert/strict";
import { isOversizedFigmaRequest, isSafeSegment } from "./figma.js";

test("instance-internal node ids are safe segments", () => {
  // Children of an INSTANCE have ids like I107:848;107:900 — rejecting the
  // semicolon would otherwise silently disable node validation for annotation batches.
  assert.ok(isSafeSegment("I107:848;107:900"));
  assert.ok(isSafeSegment("I107:848;107:900;42:7"));
  assert.ok(isSafeSegment("107:848"));
  assert.ok(isSafeSegment("file-key_ABC123"));
});

test("path-breaking characters are rejected", () => {
  assert.ok(!isSafeSegment("../etc/passwd"));
  assert.ok(!isSafeSegment("a/b"));
  assert.ok(!isSafeSegment("a?x=1"));
  assert.ok(!isSafeSegment("a#frag"));
  assert.ok(!isSafeSegment(""));
  assert.ok(!isSafeSegment("a b"));
});

// --- pagination guards (Phase 3) ---

import { FigmaClient } from "./figma.js";

test("all file content endpoints fail closed before fetching outside the review key", async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
    requests.push(String(url));
    assert.equal(init.redirect, "error");
    return Response.json({ versions: [], nodes: {}, images: {} });
  });
  const contentReads = [
    (client: FigmaClient, key: string) => client.getFile(key),
    (client: FigmaClient, key: string) => client.getNodes(key, ["1:1"]),
    (client: FigmaClient, key: string) => client.getVersions(key),
    (client: FigmaClient, key: string) => client.getImages(key, ["1:1"]),
    (client: FigmaClient, key: string) => client.getLocalVariables(key),
  ];
  for (const read of contentReads) {
    await assert.rejects(async () => read(new FigmaClient("synthetic", "SelectedFile"), "OtherFile"), /restricted to the file selected/);
    await assert.rejects(async () => read(new FigmaClient("synthetic"), "SelectedFile"), /FIGMA_REVIEW_FILE_KEY/);
  }
  assert.equal(requests.length, 0, "denied reads never send the OAuth credential");
  const scoped = new FigmaClient("synthetic", "SelectedFile");
  for (const read of contentReads) await read(scoped, "SelectedFile");
  assert.equal(requests.length, contentReads.length);
  // Published component/library names remain available for identifying used libraries.
  await scoped.getComponent("PublishedComponent");
  await scoped.getFileMeta("LibraryFile");
});

test("published-variable library lookups stay free while local variables stay pinned", async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
    requests.push(String(url));
    assert.equal(init.redirect, "error");
    return Response.json({ meta: { variables: {}, variableCollections: {} } });
  });
  const scoped = new FigmaClient("synthetic", "SelectedFile");
  // The shared team library is a different file from the one under review.
  await scoped.getPublishedVariables("TeamLibraryFile");
  await scoped.getPublishedVariables("SelectedFile");
  // Like the other library metadata lookups, it does not depend on the pin.
  await new FigmaClient("synthetic").getPublishedVariables("TeamLibraryFile");
  await new FigmaClient("synthetic").getFileMeta("TeamLibraryFile");
  assert.deepEqual(requests, [
    "https://api.figma.com/v1/files/TeamLibraryFile/variables/published",
    "https://api.figma.com/v1/files/SelectedFile/variables/published",
    "https://api.figma.com/v1/files/TeamLibraryFile/variables/published",
    "https://api.figma.com/v1/files/TeamLibraryFile/meta",
  ]);
  // Local variables carry values, so the same library file is still refused.
  await assert.rejects(() => scoped.getLocalVariables("TeamLibraryFile"), /restricted to the file selected/);
  await assert.rejects(() => scoped.getNodes("TeamLibraryFile", ["1:1"]), /restricted to the file selected/);
  assert.equal(requests.length, 4, "refused reads never reach Figma");
});

test("the library-metadata exemption matches exact paths, not prefixes", async (t) => {
  // Pagination is the one path that requests a URL the client did not build,
  // so use it to probe paths that only resemble the exempt endpoints.
  const nearMisses = [
    "https://api.figma.com/v1/files/OtherFile/variables/local",
    "https://api.figma.com/v1/files/OtherFile/variables",
    "https://api.figma.com/v1/files/OtherFile/variables/published/",
    "https://api.figma.com/v1/files/OtherFile/variables/published/extra",
    "https://api.figma.com/v1/files/OtherFile/variables/published%2F..%2Fnodes",
    "https://api.figma.com/v1/files/OtherFile/variables/published/../../nodes?ids=1:1",
    "https://api.figma.com/v1/files/OtherFile/nodes?ids=1:1&x=/variables/published",
    "https://api.figma.com/v1/files/OtherFile/meta/extra",
    "https://api.figma.com/v1/images/OtherFile/meta",
    "https://api.figma.com/v1/images/OtherFile/variables/published",
  ];
  for (const nextPage of nearMisses) {
    let calls = 0;
    const mock = t.mock.method(globalThis, "fetch", async () => {
      calls++;
      return Response.json({ versions: [], pagination: { next_page: nextPage } });
    });
    await assert.rejects(
      () => new FigmaClient("synthetic", "SelectedFile").getVersions("SelectedFile"),
      /restricted to the file selected/,
      nextPage,
    );
    assert.equal(calls, 1, nextPage);
    mock.mock.restore();
  }
});

test("pagination cannot change the reviewed file key", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ versions: [], pagination: { next_page: "https://api.figma.com/v1/files/OtherFile/versions" } });
  });
  await assert.rejects(() => new FigmaClient("synthetic", "SelectedFile").getVersions("SelectedFile"), /restricted to the file selected/);
  assert.equal(calls, 1);
});

test("recognizes only size-related Figma client errors", () => {
  assert.equal(
    isOversizedFigmaRequest(new Error("Figma API 400 Bad Request — Request too large")),
    true,
  );
  assert.equal(isOversizedFigmaRequest(new Error("Figma API 400 Bad Request — Invalid node id")), false);
  assert.equal(isOversizedFigmaRequest(new Error("Figma API 401 Unauthorized — Request too large")), false);
  assert.equal(isOversizedFigmaRequest(new Error("Figma API 413 Payload Too Large")), true);
});

test("getNodes splits an oversized request and merges the node responses", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const requestedBatches: string[][] = [];
  globalThis.fetch = (async (url: any) => {
    const ids = new URL(String(url)).searchParams.get("ids")!.split(",");
    requestedBatches.push(ids);
    if (ids.length > 1) {
      return new Response(JSON.stringify({ status: 400, err: "Request too large" }), {
        status: 400,
        statusText: "Bad Request",
      });
    }
    return new Response(JSON.stringify({
      nodes: { [ids[0]]: { document: { id: ids[0], name: `Node ${ids[0]}` } } },
    }), { status: 200 });
  }) as typeof fetch;

  const client = new FigmaClient("token", "KEY");
  const response = await client.getNodes("KEY", ["1:1", "2:2", "3:3", "4:4"]);

  assert.deepEqual(Object.keys(response.nodes), ["1:1", "2:2", "3:3", "4:4"]);
  assert.equal(requestedBatches.length, 7);
  assert.deepEqual(requestedBatches.at(-1), ["4:4"]);
  assert.equal(client.getRequestStats().failed, 3, "failed oversized attempts remain visible in telemetry");
});

test("getNodes expands a single oversized area through its direct children", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const requested: Array<{ ids: string[]; depth: string | null }> = [];
  globalThis.fetch = (async (url: any) => {
    const parsed = new URL(String(url));
    const ids = parsed.searchParams.get("ids")!.split(",");
    requested.push({ ids, depth: parsed.searchParams.get("depth") });
    if (ids.length === 1 && ids[0] === "root" && !parsed.searchParams.has("depth")) {
      return new Response(JSON.stringify({ status: 400, err: "Request too large" }), {
        status: 400,
        statusText: "Bad Request",
      });
    }
    if (ids[0] === "root") {
      return new Response(JSON.stringify({
        nodes: {
          root: {
            document: {
              id: "root",
              name: "Large area",
              type: "SECTION",
              children: [
                { id: "child-a", name: "A", type: "FRAME" },
                { id: "child-b", name: "B", type: "FRAME" },
              ],
            },
          },
        },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      nodes: Object.fromEntries(ids.map((id) => [id, {
        document: { id, name: id, type: "FRAME", children: [{ id: `${id}-text`, name: "Text", type: "TEXT" }] },
        styles: { [`style-${id}`]: { name: `Style ${id}` } },
      }])),
    }), { status: 200 });
  }) as typeof fetch;

  const client = new FigmaClient("token", "KEY");
  const response = await client.getNodes("KEY", ["root"]);
  const root = response.nodes.root;

  assert.deepEqual(root.document.children.map((child: any) => child.id), ["child-a", "child-b"]);
  assert.deepEqual(root.document.children[0].children.map((child: any) => child.id), ["child-a-text"]);
  assert.deepEqual(Object.keys(root.styles), ["style-child-a", "style-child-b"]);
  assert.deepEqual(requested, [
    { ids: ["root"], depth: null },
    { ids: ["root"], depth: "1" },
    { ids: ["child-a", "child-b"], depth: null },
  ]);
});

test("getNodes does not split an unrelated 400", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ status: 400, err: "Invalid node id" }), {
      status: 400,
      statusText: "Bad Request",
    });
  }) as typeof fetch;

  const client = new FigmaClient("token", "KEY");
  await assert.rejects(() => client.getNodes("KEY", ["1:1", "2:2"]), /Figma API 400/);
  assert.equal(calls, 1);
});

test("getVersions follows pagination.next_page and merges pages", async (t) => {
  const pages: Record<string, unknown> = {
    "https://api.figma.com/v1/files/KEY/versions": {
      versions: [{ id: "v3" }, { id: "v2" }],
      pagination: { next_page: "https://api.figma.com/v1/files/KEY/versions?before=2" },
    },
    "https://api.figma.com/v1/files/KEY/versions?before=2": {
      versions: [{ id: "v1" }],
    },
  };
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  globalThis.fetch = (async (url: any) => {
    const body = pages[String(url)];
    if (!body) return new Response("not found", { status: 404, statusText: "Not Found" });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;

  const client = new FigmaClient("token", "KEY");
  const versions = await client.getVersions("KEY");
  assert.deepEqual(versions.versions.map((v: any) => v.id), ["v3", "v2", "v1"]);
});

test("request telemetry records rate-limit retries without exposing the token", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) {
      return new Response("rate limited", {
        status: 429,
        headers: { "retry-after": "0.001" },
      });
    }
    return new Response(JSON.stringify({ versions: [] }), { status: 200 });
  }) as typeof fetch;

  const client = new FigmaClient("secret-token", "KEY");
  await client.getVersions("KEY");
  const stats = client.getRequestStats();
  assert.equal(stats.requests, 1, "one logical request is measured across retries");
  assert.equal(stats.retries, 1);
  assert.equal(stats.rateLimited, 1);
  assert.equal(stats.slowest?.attempts, 2);
  assert.ok(stats.slowest?.path.endsWith("/versions"));
  assert.ok(!JSON.stringify(stats).includes("secret-token"));
});

test("transient network rejection is retried but an explicit timeout is not", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) throw new TypeError("fetch failed");
    return new Response(JSON.stringify({ versions: [] }), { status: 200 });
  }) as typeof fetch;

  const client = new FigmaClient("token", "KEY");
  await client.getVersions("KEY");
  const stats = client.getRequestStats();
  assert.equal(calls, 2);
  assert.equal(stats.requests, 1);
  assert.equal(stats.retries, 1);
  assert.equal(stats.failed, 0);
  assert.ok(stats.retryAfterMs >= 100);
});

test("pagination refuses to follow a next_page pointing off api.figma.com", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ versions: [], pagination: { next_page: "https://evil.example.com/x" } }),
      { status: 200 },
    )) as typeof fetch;

  const client = new FigmaClient("token", "KEY");
  await assert.rejects(() => client.getVersions("KEY"), /api\.figma\.com/);
});

test("a hung request times out with a clear error instead of stalling forever", async (t) => {
  const realFetch = globalThis.fetch;
  const realTimeout = process.env.FIGMA_TIMEOUT_MS;
  t.after(() => {
    globalThis.fetch = realFetch;
    if (realTimeout === undefined) delete process.env.FIGMA_TIMEOUT_MS;
    else process.env.FIGMA_TIMEOUT_MS = realTimeout;
  });
  process.env.FIGMA_TIMEOUT_MS = "50";
  // AbortSignal.timeout() timers do not keep the event loop alive. On Node 22 the
  // test runner then gives up before the deadline fires, so hold the loop open.
  const keepAlive = setTimeout(() => {}, 5000);
  t.after(() => clearTimeout(keepAlive));
  // A fetch that never resolves — only the abort signal can end it.
  globalThis.fetch = ((_url: any, init: any) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () =>
        reject(Object.assign(new Error("aborted"), { name: "TimeoutError" })),
      );
    })) as typeof fetch;

  const client = new FigmaClient("token", "KEY");
  const start = Date.now();
  await assert.rejects(() => client.getVersions("KEY"), /timed out after \d+s/);
  assert.ok(Date.now() - start < 2000, "must fail fast via the deadline, not hang");
  assert.equal(client.getRequestStats().timeouts, 1);
});
