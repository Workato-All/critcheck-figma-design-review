import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { restrictToOwner } from "./private-file.mjs";

const FIGMA_AUTHORIZE_URL = "https://www.figma.com/oauth";
const FIGMA_TOKEN_URL = "https://api.figma.com/v1/oauth/token";
const STATE_TTL_MS = 10 * 60_000;
const REFRESH_EARLY_MS = 60_000;

// Least privilege: only what the MCP reader calls — /v1/me, file content,
// nodes and renders, file metadata, versions, and published component lookups.
// Every scope here must also be enabled on the adopter's Figma OAuth app.
// Annotation writes happen through the Plugin API, so no write scope is
// requested. Enterprise variable access remains opt-in because it is
// unavailable on non-Enterprise plans.
export const FIGMA_OAUTH_SCOPES = Object.freeze([
  "current_user:read",
  "file_content:read",
  "file_metadata:read",
  "file_versions:read",
  "library_assets:read",
]);
export const FIGMA_ENTERPRISE_VARIABLE_SCOPE = "file_variables:read";

function base64Url(value) {
  return Buffer.from(value).toString("base64url");
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function asTokenRecord(payload, now = Date.now()) {
  if (!payload || typeof payload !== "object") throw new Error("Figma OAuth token response was not an object");
  const accessToken = String(payload.access_token || "").trim();
  const refreshToken = String(payload.refresh_token || "").trim();
  const expiresIn = Number(payload.expires_in);
  if (!accessToken || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error("Figma OAuth token response is missing an access token, refresh token, or expiry");
  }
  return {
    accessToken,
    refreshToken,
    expiresAt: now + Math.floor(expiresIn * 1000),
    userId: payload.user_id_string ? String(payload.user_id_string) : null,
  };
}

/** Backend-only Figma OAuth authorization-code flow with PKCE and one-time state. */
export class FigmaOAuth {
  constructor({ clientId, clientSecret, redirectUri, tokenPath, scopes = FIGMA_OAUTH_SCOPES, fetchImpl = fetch, now = () => Date.now() } = {}) {
    this.clientId = String(clientId || "").trim();
    this.clientSecret = String(clientSecret || "").trim();
    this.redirectUri = String(redirectUri || "").trim();
    this.tokenPath = tokenPath;
    this.scopes = Array.from(new Set(scopes)).map((scope) => String(scope).trim()).filter(Boolean);
    this.fetch = fetchImpl;
    this.now = now;
    this.states = new Map();
  }

  get configured() {
    return !!(this.clientId && this.clientSecret && this.redirectUri && this.tokenPath);
  }

  assertConfigured() {
    if (!this.configured) {
      throw new Error("Figma OAuth is not configured. Set FIGMA_OAUTH_CLIENT_ID, FIGMA_OAUTH_CLIENT_SECRET, and FIGMA_OAUTH_REDIRECT_URI.");
    }
  }

  authorizationUrl() {
    this.assertConfigured();
    this.pruneStates();
    const state = base64Url(randomBytes(32));
    const verifier = base64Url(randomBytes(64));
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    this.states.set(state, { verifier, expiresAt: this.now() + STATE_TTL_MS });
    const url = new URL(FIGMA_AUTHORIZE_URL);
    url.searchParams.set("client_id", this.clientId);
    url.searchParams.set("redirect_uri", this.redirectUri);
    url.searchParams.set("scope", this.scopes.join(","));
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    return url.toString();
  }

  async completeAuthorization({ code, state }) {
    this.assertConfigured();
    const pending = this.consumeState(state);
    const authorizationCode = String(code || "").trim();
    if (!authorizationCode) throw new Error("Figma OAuth callback did not include an authorization code");
    const body = new URLSearchParams({
      redirect_uri: this.redirectUri,
      code: authorizationCode,
      grant_type: "authorization_code",
      code_verifier: pending.verifier,
    });
    const tokens = await this.requestToken(body);
    const record = asTokenRecord(tokens, this.now());
    await this.writeTokens(record);
    return this.publicStatus(record);
  }

  async status() {
    if (!this.configured) return { configured: false, connected: false };
    const tokens = await this.readTokens();
    return this.publicStatus(tokens);
  }

  async disconnect() {
    if (!this.tokenPath) return { configured: this.configured, connected: false };
    try {
      await unlink(this.tokenPath);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    return { configured: this.configured, connected: false };
  }

  async accessToken() {
    this.assertConfigured();
    let tokens = await this.readTokens();
    if (!tokens) throw new Error("Figma OAuth is not connected. Connect the Figma OAuth app in Backend settings.");
    if (tokens.expiresAt > this.now() + REFRESH_EARLY_MS) return tokens.accessToken;
    const refreshed = await this.requestToken(new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken,
    }));
    // Figma documents refresh_token as reusable, but preserve a rotated token
    // if the provider sends one so this storage remains forward-compatible.
    tokens = {
      ...asTokenRecord({ ...refreshed, refresh_token: refreshed.refresh_token || tokens.refreshToken }, this.now()),
      userId: refreshed.user_id_string ? String(refreshed.user_id_string) : tokens.userId,
    };
    await this.writeTokens(tokens);
    return tokens.accessToken;
  }

  consumeState(state) {
    this.pruneStates();
    const key = String(state || "");
    // Do not look up arbitrary values until after a constant-time comparison.
    // The state is immediately removed whether it succeeds or fails, so it can
    // never be replayed after a callback attempt.
    let match = null;
    for (const [candidate, pending] of this.states) {
      if (safeEqual(candidate, key)) {
        match = { candidate, pending };
        break;
      }
    }
    if (!match) throw new Error("Figma OAuth state is invalid, expired, or already used");
    this.states.delete(match.candidate);
    if (match.pending.expiresAt <= this.now()) throw new Error("Figma OAuth state has expired");
    return match.pending;
  }

  pruneStates() {
    const now = this.now();
    for (const [state, pending] of this.states) {
      if (pending.expiresAt <= now) this.states.delete(state);
    }
  }

  async requestToken(body) {
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64");
    const response = await this.fetch(FIGMA_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : {}; } catch { /* handled below */ }
    if (!response.ok) {
      const detail = payload?.err ?? payload?.message ?? response.statusText;
      throw new Error(`Figma OAuth token exchange failed (${response.status}): ${String(detail).slice(0, 180)}`);
    }
    return payload;
  }

  async readTokens() {
    if (!this.tokenPath) return null;
    try {
      const raw = await readFile(this.tokenPath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed?.accessToken || !parsed?.refreshToken || !Number.isFinite(parsed?.expiresAt)) return null;
      return {
        accessToken: String(parsed.accessToken),
        refreshToken: String(parsed.refreshToken),
        expiresAt: Number(parsed.expiresAt),
        userId: parsed.userId ? String(parsed.userId) : null,
      };
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw new Error("Could not read the persisted Figma OAuth tokens");
    }
  }

  async writeTokens(record) {
    this.assertConfigured();
    const temporaryPath = `${this.tokenPath}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`;
    try {
      await writeFile(temporaryPath, `${JSON.stringify(record)}\n`, { mode: 0o600, flag: "wx" });
      await restrictToOwner(temporaryPath);
      await rename(temporaryPath, this.tokenPath);
      await restrictToOwner(this.tokenPath);
    } finally {
      try { await unlink(temporaryPath); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    }
  }

  publicStatus(tokens) {
    const expiresAt = tokens?.expiresAt ?? null;
    return {
      configured: this.configured,
      connected: !!tokens,
      expiresAt,
      expiresSoon: !!expiresAt && expiresAt <= this.now() + REFRESH_EARLY_MS,
      userId: tokens?.userId ?? null,
    };
  }
}
