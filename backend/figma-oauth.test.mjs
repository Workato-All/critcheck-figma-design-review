import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FIGMA_ENTERPRISE_VARIABLE_SCOPE, FIGMA_OAUTH_SCOPES, FigmaOAuth } from "./figma-oauth.mjs";

async function withOAuth(run) {
  const directory = await mkdtemp(join(tmpdir(), "design-check-oauth-"));
  const requests = [];
  const responses = [
    { access_token: "access-one", refresh_token: "refresh-one", expires_in: 1, user_id_string: "42" },
    { access_token: "access-two", expires_in: 3600 },
  ];
  const oauth = new FigmaOAuth({
    clientId: "client-id",
    clientSecret: "client-secret",
    redirectUri: "http://localhost:8787/oauth/figma/callback",
    tokenPath: join(directory, "tokens.json"),
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return new Response(JSON.stringify(responses.shift()), { status: 200 });
    },
  });
  try {
    await run({ oauth, requests, tokenPath: join(directory, "tokens.json") });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("OAuth authorization URL requests only read scopes the reader uses, PKCE, and one-time state", async () => {
  await withOAuth(async ({ oauth, requests, tokenPath }) => {
    const url = new URL(oauth.authorizationUrl());
    assert.equal(url.origin, "https://www.figma.com");
    assert.equal(url.searchParams.get("scope"), FIGMA_OAUTH_SCOPES.join(","));
    assert.deepEqual(FIGMA_OAUTH_SCOPES, [
    "current_user:read",
    "file_content:read",
    "file_metadata:read",
    "file_versions:read",
    "library_assets:read",
    ]);
    assert.ok(!FIGMA_OAUTH_SCOPES.some((scope) => scope.endsWith(":write")), "no write scope is requested");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.ok(url.searchParams.get("code_challenge"));
    const status = await oauth.completeAuthorization({
      code: "authorization-code",
      state: url.searchParams.get("state"),
    });
    assert.equal(status.connected, true);
    assert.equal(requests.length, 1);
    assert.match(requests[0].init.headers.Authorization, /^Basic /);
    assert.match(requests[0].init.body, /grant_type=authorization_code/);
    assert.match(requests[0].init.body, /code_verifier=/);
    if (process.platform !== "win32") assert.equal((await stat(tokenPath)).mode & 0o777, 0o600);
    await assert.rejects(
      oauth.completeAuthorization({ code: "second-code", state: url.searchParams.get("state") }),
      /already used|invalid/,
    );
  });
});

test("Enterprise variable access is opt-in rather than required for OAuth", () => {
  const oauth = new FigmaOAuth({
    clientId: "client-id",
    clientSecret: "client-secret",
    redirectUri: "http://localhost:8787/oauth/figma/callback",
    tokenPath: join(tmpdir(), "design-check-oauth-scopes.json"),
    scopes: [...FIGMA_OAUTH_SCOPES, FIGMA_ENTERPRISE_VARIABLE_SCOPE],
  });
  const requestedScopes = new URL(oauth.authorizationUrl()).searchParams.get("scope").split(",");
  assert.ok(requestedScopes.includes(FIGMA_ENTERPRISE_VARIABLE_SCOPE));
  assert.equal(FIGMA_OAUTH_SCOPES.includes(FIGMA_ENTERPRISE_VARIABLE_SCOPE), false);
});

test("expired OAuth access tokens refresh automatically and expose no secret in status", async () => {
  await withOAuth(async ({ oauth, requests }) => {
    const url = new URL(oauth.authorizationUrl());
    await oauth.completeAuthorization({ code: "authorization-code", state: url.searchParams.get("state") });
    assert.equal(await oauth.accessToken(), "access-two");
    assert.equal(requests.length, 2);
    assert.match(requests[1].init.body, /grant_type=refresh_token/);
    const status = await oauth.status();
    assert.equal(status.connected, true);
    assert.equal(Object.hasOwn(status, "accessToken"), false);
    assert.equal(Object.hasOwn(status, "refreshToken"), false);
  });
});

test("OAuth reports configuration without attempting a token exchange", async () => {
  const oauth = new FigmaOAuth({ tokenPath: join(tmpdir(), "unused-oauth.json") });
  assert.deepEqual(await oauth.status(), { configured: false, connected: false });
  assert.throws(() => oauth.authorizationUrl(), /not configured/);
});
