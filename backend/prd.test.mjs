import test from "node:test";
import assert from "node:assert/strict";
import { classifyAtlassianLink, detectJiraKeys, resolvePrdContext } from "./prd.mjs";

const ENV_KEYS = [
  "ATLASSIAN_EMAIL",
  "ATLASSIAN_API_TOKEN",
  "ATLASSIAN_ACCESS_TOKEN",
  "JIRA_BASE_URL",
  "CONFLUENCE_BASE_URL",
  "ATLASSIAN_ALLOWED_HOSTS",
  "JIRA_PROJECT_KEYS",
];

const CREDENTIALS = {
  ATLASSIAN_EMAIL: "designer@example.com",
  ATLASSIAN_API_TOKEN: "test-token",
  JIRA_BASE_URL: "https://example.atlassian.net",
  CONFLUENCE_BASE_URL: "https://example.atlassian.net/wiki",
};

/** Run `fn` with a stubbed fetch and a clean Atlassian env. */
async function withAtlassian({ env = CREDENTIALS, handler }, fn) {
  const previousFetch = globalThis.fetch;
  const previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const calls = [];
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, env);
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = previousFetch;
    for (const key of ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  }
}

function jiraResponse(key, { summary = "Untitled", description = "" } = {}) {
  return new Response(JSON.stringify({
    key,
    fields: {
      summary,
      description: description
        ? { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: description }] }] }
        : null,
    },
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function confluenceResponse(title, body) {
  return new Response(JSON.stringify({
    title,
    space: { name: "Product" },
    body: { storage: { value: `<p>${body}</p>` } },
    ancestors: [],
  }), { status: 200, headers: { "content-type": "application/json" } });
}

test("classifies Jira and Confluence page links without guessing unsupported links", () => {
  assert.deepEqual(
    classifyAtlassianLink("https://example.atlassian.net/browse/PROJ-123"),
    { provider: "jira", url: "https://example.atlassian.net/browse/PROJ-123", key: "PROJ-123" },
  );
  assert.deepEqual(
    classifyAtlassianLink("https://example.atlassian.net/wiki/spaces/UX/pages/456789/PRD"),
    { provider: "confluence", url: "https://example.atlassian.net/wiki/spaces/UX/pages/456789/PRD", pageId: "456789" },
  );
  assert.equal(classifyAtlassianLink("https://example.com/docs/prd"), null);
  // A link that ends a sentence has trailing punctuation captured by LINK_RE
  // (e.g. "(...pages/123456)."); trimUrl must strip it before the pageId regex runs.
  assert.deepEqual(
    classifyAtlassianLink("https://example.atlassian.net/wiki/spaces/DES/pages/123456)."),
    { provider: "confluence", url: "https://example.atlassian.net/wiki/spaces/DES/pages/123456", pageId: "123456" },
  );
});

test("resolves embedded Jira and Confluence links into PRD context", async () => {
  const previousFetch = globalThis.fetch;
  const previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const calls = [];
  Object.assign(process.env, {
    ATLASSIAN_EMAIL: "designer@example.com",
    ATLASSIAN_API_TOKEN: "test-token",
    JIRA_BASE_URL: "https://example.atlassian.net",
    CONFLUENCE_BASE_URL: "https://example.atlassian.net/wiki",
  });
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("/rest/api/3/issue/PROJ-123")) {
      return new Response(JSON.stringify({
        key: "PROJ-123",
        fields: {
          summary: "Activation requirements",
          status: { name: "In Progress" },
          description: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "User can recover from timeout." }] }] },
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      title: "Activation PRD",
      space: { name: "Product" },
      body: { storage: { value: "<p>Show a recovery action.</p>" } },
      ancestors: [],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await resolvePrdContext(
      "Review against https://example.atlassian.net/browse/PROJ-123 and https://example.atlassian.net/wiki/spaces/UX/pages/456789/PRD.",
    );
    assert.match(result, /Activation requirements/);
    assert.match(result, /User can recover from timeout/);
    assert.match(result, /Activation PRD/);
    assert.match(result, /Show a recovery action/);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.init.headers.Authorization.startsWith("Basic ")));
  } finally {
    globalThis.fetch = previousFetch;
    for (const key of ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  }
});

test("detects bare issue keys and honours the JIRA_PROJECT_KEYS guard", () => {
  const previous = process.env.JIRA_PROJECT_KEYS;
  try {
    delete process.env.JIRA_PROJECT_KEYS;
    assert.deepEqual(detectJiraKeys("ABC-123 Billing settings"), ["ABC-123"]);
    assert.deepEqual(detectJiraKeys("abc-123 lowercase is not a key"), []);
    assert.deepEqual(detectJiraKeys("no ticket here"), []);
    // Unguarded, canvas-ish names match — which is exactly why the guard exists.
    assert.deepEqual(detectJiraKeys("ROW-1 explorations"), ["ROW-1"]);
    process.env.JIRA_PROJECT_KEYS = "ABC,DEF";
    assert.deepEqual(detectJiraKeys("ROW-1 explorations"), []);
    assert.deepEqual(detectJiraKeys("ABC-123 Billing settings"), ["ABC-123"]);
  } finally {
    if (previous === undefined) delete process.env.JIRA_PROJECT_KEYS;
    else process.env.JIRA_PROJECT_KEYS = previous;
  }
});

test("resolves a bare key lifted from the Figma file name", async () => {
  await withAtlassian({
    handler: (url) => jiraResponse("ABC-123", { summary: "Billing settings: full migration" }),
  }, async (calls) => {
    const result = await resolvePrdContext("ABC-123");
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/rest\/api\/3\/issue\/ABC-123/);
    assert.match(result, /Billing settings: full migration/);
  });
});

test("follows a Confluence PRD linked from the Jira issue, but only one hop", async () => {
  await withAtlassian({
    handler: (url) => {
      if (url.includes("/issue/ABC-123")) {
        return jiraResponse("ABC-123", {
          summary: "Billing settings",
          description: "Full PRD: https://example.atlassian.net/wiki/spaces/PM/pages/1234567890/Billing",
        });
      }
      if (url.includes("/content/1234567890")) {
        // The PRD links onward; depth 2 must NOT be fetched.
        return confluenceResponse(
          "Billing settings PRD",
          "Show a recovery action. See https://example.atlassian.net/wiki/spaces/PM/pages/999/Deeper",
        );
      }
      return confluenceResponse("Too deep", "should never be fetched");
    },
  }, async (calls) => {
    const result = await resolvePrdContext("ABC-123");
    assert.match(result, /Billing settings/);
    assert.match(result, /Show a recovery action/);
    assert.doesNotMatch(result, /should never be fetched/);
    assert.equal(calls.length, 2, "seed + one hop only");
  });
});

test("the same page reached twice is fetched once", async () => {
  await withAtlassian({
    handler: (url) => {
      if (url.includes("/issue/ABC-123")) {
        return jiraResponse("ABC-123", {
          summary: "Billing settings",
          description: "PRD: https://example.atlassian.net/wiki/spaces/PM/pages/1234567890/Billing",
        });
      }
      return confluenceResponse("Billing settings PRD", "Body");
    },
  }, async (calls) => {
    // The key and the Confluence link are both given up front; the issue then
    // links the same Confluence page again.
    await resolvePrdContext("ABC-123 https://example.atlassian.net/wiki/spaces/PM/pages/1234567890/Billing");
    assert.equal(calls.length, 2);
  });
});

test("a bad inferred key degrades instead of failing the review", async () => {
  await withAtlassian({
    handler: () => new Response("not found", { status: 404, statusText: "Not Found" }),
  }, async () => {
    const result = await resolvePrdContext("ROW-1 explorations");
    assert.match(result, /ROW-1 explorations/, "original text is preserved");
    assert.match(result, /PRD context not retrieved/);
    assert.match(result, /404/);
  });
});

test("strips Jira smartlink wrappers while keeping the URL", async () => {
  await withAtlassian({
    handler: (url) => {
      if (url.includes("/issue/ABC-123")) {
        return jiraResponse("ABC-123", {
          summary: "Billing settings",
          description: 'Full PRD: <custom data-type="smartlink" data-id="id-0">https://example.atlassian.net/wiki/spaces/PM/pages/1234567890/Billing</custom>',
        });
      }
      return confluenceResponse("Billing settings PRD", "Body text");
    },
  }, async () => {
    const result = await resolvePrdContext("ABC-123");
    assert.doesNotMatch(result, /data-type="smartlink"/);
    assert.match(result, /Body text/, "the wrapped URL is still followed");
  });
});

test("fails clearly instead of silently ignoring a supported PRD link without credentials", async () => {
  const previousEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.JIRA_BASE_URL = "https://example.atlassian.net";
  try {
    await assert.rejects(
      resolvePrdContext("https://example.atlassian.net/browse/PROJ-123"),
      /configure ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN/,
    );
  } finally {
    for (const key of ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  }
});

test("failed bare keys stop at a fixed number of attempts and the skipped count is true", async () => {
  const noise = Array.from({ length: 60 }, (_, i) => `FR-${i + 1}`).join(" ");
  await withAtlassian({
    handler: () => new Response("not found", { status: 404, statusText: "Not Found" }),
  }, async (calls) => {
    const result = await resolvePrdContext(`Requirements ${noise} and ISO-27001`);
    assert.equal(calls.length, 12, "one Jira call per attempt, capped");
    assert.match(result, /49 further linked page\(s\) not fetched/);
    assert.match(result, /PRD context not retrieved/);
  });
});

