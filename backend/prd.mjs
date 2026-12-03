const MAX_CONTEXT_CHARS = 60_000;
const MAX_RESPONSE_CHARS = 2_000_000;
const LINK_RE = /https?:\/\/[^\s<>"'`]+/g;
const BARE_KEY_RE = /\b([A-Z][A-Z0-9_]*-\d+)\b/g;
/** A Jira initiative usually links the real PRD, so follow one hop past the
 *  seed links — but only one, or a wiki cross-link web becomes the prompt. */
const MAX_LINK_DEPTH = 1;
const MAX_RESOLVED_LINKS = 6;
// Failed lookups count too. Bare keys are lifted from the whole PRD text, so a
// document full of "FR-12" or "ISO-27001" would otherwise cost one Jira call
// per token before the review even starts.
const MAX_FETCH_ATTEMPTS = MAX_RESOLVED_LINKS * 2;

function trimUrl(value) {
  return String(value || "").replace(/[),.;:!?}]+$/g, "");
}

function envFirst(...names) {
  for (const name of names) {
    const value = String(process.env[name] || "").trim();
    if (value) return value;
  }
  return "";
}

function providerConfig(provider) {
  const upper = provider.toUpperCase();
  const source = provider === "confluence" ? process.env.CONFLUENCE_BASE_URL : process.env.JIRA_BASE_URL;
  const email = envFirst(`${upper}_EMAIL`, "ATLASSIAN_EMAIL");
  const apiToken = envFirst(`${upper}_API_TOKEN`, `${upper}_TOKEN`, "ATLASSIAN_API_TOKEN");
  const accessToken = envFirst(`${upper}_ACCESS_TOKEN`, "ATLASSIAN_ACCESS_TOKEN");
  return { baseUrl: String(source || "").trim(), email, apiToken, accessToken };
}

function allowedHosts() {
  return new Set(
    String(process.env.ATLASSIAN_ALLOWED_HOSTS || "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
}

function assertAllowedHost(url, provider) {
  const host = url.hostname.toLowerCase();
  const config = providerConfig(provider);
  const configuredHost = config.baseUrl ? new URL(config.baseUrl).hostname.toLowerCase() : "";
  const explicitHosts = allowedHosts();
  if (host !== configuredHost && !explicitHosts.has(host)) {
    throw new Error(
      `${provider} PRD link host ${url.hostname} is not allowed. Set ${provider.toUpperCase()}_BASE_URL or ATLASSIAN_ALLOWED_HOSTS; credentials are never sent to an unlisted host.`,
    );
  }
}

function authHeaders(provider) {
  const config = providerConfig(provider);
  if (config.accessToken) return { Authorization: `Bearer ${config.accessToken}` };
  if (config.email && config.apiToken) {
    return {
      Authorization: `Basic ${Buffer.from(`${config.email}:${config.apiToken}`).toString("base64")}`,
    };
  }
  throw new Error(
    `Cannot resolve ${provider} PRD links: configure ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN (or provider-specific credentials) in the backend environment.`,
  );
}

function apiBase(provider, sourceUrl) {
  const config = providerConfig(provider);
  if (config.baseUrl) return config.baseUrl.replace(/\/+$/, "");
  return `${sourceUrl.origin}${provider === "confluence" ? "/wiki" : ""}`;
}

async function fetchJson(url, provider) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error(`Only HTTPS ${provider} links are supported`);
  assertAllowedHost(parsed, provider);
  const response = await fetch(parsed, {
    headers: { Accept: "application/json", ...authHeaders(provider) },
    signal: AbortSignal.timeout(Number(process.env.ATLASSIAN_TIMEOUT_MS) || 20_000),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${provider} API ${response.status} ${response.statusText}${body ? ` — ${body.slice(0, 240)}` : ""}`);
  }
  if (body.length > MAX_RESPONSE_CHARS) throw new Error(`${provider} response is too large to use as PRD context`);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${provider} returned a non-JSON response for ${parsed.pathname}`);
  }
}

/** Flatten Atlassian Document Format and ordinary strings into reviewable text. */
export function richTextToPlain(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(richTextToPlain).join("");
  if (typeof value !== "object") return String(value);
  const text = value.type === "text" ? String(value.text || "") : "";
  const children = value.content ? richTextToPlain(value.content) : "";
  const block = new Set([
    "paragraph", "heading", "blockquote", "bulletList", "orderedList",
    "listItem", "codeBlock", "rule", "tableRow", "panel",
  ]).has(value.type);
  return `${text}${children}${block ? "\n" : ""}`;
}

/** Jira hands back smartlink/inline-card wrappers around bare URLs. Drop the
 *  tag, keep the URL — the one-hop pass needs it. */
function stripInlineMarkup(value) {
  return String(value || "")
    .replace(/<\/?custom\b[^>]*>/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function htmlToPlain(value) {
  return String(value || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|table|ul|ol)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function jiraIssueKey(url) {
  const match = url.pathname.match(/\/(?:browse|issues)\/([A-Z][A-Z0-9_]*-\d+)/i) ||
    url.pathname.match(/\/rest\/api\/3\/issue\/([A-Z][A-Z0-9_]*-\d+)/i);
  return match?.[1]?.toUpperCase() || null;
}

function confluencePageId(url) {
  const match = url.pathname.match(/\/pages\/(\d+)(?:\/|$)/i) ||
    url.pathname.match(/\/rest\/api\/content\/(\d+)(?:\/|$)/i);
  return match?.[1] || null;
}

/** Optional `JIRA_PROJECT_KEYS=ABC,DEF` guard. Without it any `ABC-123` shape
 *  counts, which is fine for pasted text but noisy for names lifted off the
 *  canvas ("ROW-1", "V2-3 explorations"). */
function allowedProjectKeys() {
  return new Set(
    String(process.env.JIRA_PROJECT_KEYS || "")
      .split(",")
      .map((key) => key.trim().toUpperCase())
      .filter(Boolean),
  );
}

/**
 * Bare issue keys ("ABC-123"), e.g. lifted from the Figma file name by the
 * plugin. Returns them in first-seen order, filtered by JIRA_PROJECT_KEYS.
 */
export function detectJiraKeys(text) {
  const allowed = allowedProjectKeys();
  const keys = [];
  for (const [, raw] of String(text || "").matchAll(BARE_KEY_RE)) {
    const key = raw.toUpperCase();
    if (allowed.size && !allowed.has(key.slice(0, key.lastIndexOf("-")))) continue;
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

function jiraUrlForKey(key) {
  const base = String(process.env.JIRA_BASE_URL || "").trim().replace(/\/+$/, "");
  return base ? `${base}/browse/${key}` : null;
}

export function classifyAtlassianLink(raw) {
  let url;
  try {
    url = new URL(trimUrl(raw));
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const key = jiraIssueKey(url);
  if (key) return { provider: "jira", url: url.toString(), key };
  const pageId = confluencePageId(url);
  if (pageId) return { provider: "confluence", url: url.toString(), pageId };
  return null;
}

async function resolveJira(link) {
  const base = apiBase("jira", new URL(link.url));
  const issue = await fetchJson(`${base}/rest/api/3/issue/${encodeURIComponent(link.key)}?fields=summary,description,issuetype,status,priority,labels,components,project,comment`, "jira");
  const fields = issue.fields || {};
  const lines = [
    `Jira issue ${issue.key || link.key}: ${fields.summary || "(untitled)"}`,
    fields.project?.name ? `Project: ${fields.project.name}` : "",
    fields.issuetype?.name ? `Issue type: ${fields.issuetype.name}` : "",
    fields.status?.name ? `Status: ${fields.status.name}` : "",
    fields.priority?.name ? `Priority: ${fields.priority.name}` : "",
    fields.labels?.length ? `Labels: ${fields.labels.join(", ")}` : "",
    fields.components?.length ? `Components: ${fields.components.map((item) => item.name).join(", ")}` : "",
    fields.description ? `Description:\n${stripInlineMarkup(richTextToPlain(fields.description))}` : "",
  ].filter(Boolean);
  const comments = fields.comment?.comments || [];
  if (comments.length) {
    lines.push("Comments:\n" + comments.map((comment) => stripInlineMarkup(richTextToPlain(comment.body))).filter(Boolean).join("\n---\n"));
  }
  return lines.join("\n").trim();
}

async function resolveConfluence(link) {
  const base = apiBase("confluence", new URL(link.url));
  const page = await fetchJson(`${base}/rest/api/content/${encodeURIComponent(link.pageId)}?expand=body.storage,space,version,ancestors`, "confluence");
  const ancestors = (page.ancestors || []).map((ancestor) => ancestor.title).filter(Boolean);
  const body = htmlToPlain(page.body?.storage?.value);
  return [
    `Confluence page: ${page.title || "(untitled)"}`,
    ancestors.length ? `Location: ${ancestors.join(" / ")}` : "",
    page.space?.name ? `Space: ${page.space.name}` : "",
    body ? `Content:\n${body}` : "",
  ].filter(Boolean).join("\n").trim();
}

function collectLinks(text) {
  return [...new Set((String(text || "").match(LINK_RE) || []).map(trimUrl))]
    .map(classifyAtlassianLink)
    .filter(Boolean);
}

/** Same issue/page reached two ways is one fetch. */
function linkId(link) {
  return `${link.provider}:${link.key || link.pageId}`;
}

/**
 * Resolve supported Jira/Confluence context out of the PRD field.
 *
 * Three sources feed it, and they differ in how failure is handled:
 *  - a link the user pasted        → `explicit`, errors propagate (a PRD the
 *                                    user named but we couldn't read must not
 *                                    be silently dropped);
 *  - a bare key like "ABC-123"    → `inferred` (the plugin lifts these off the
 *                                    Figma file name), errors are recorded and
 *                                    the review continues;
 *  - a link found inside retrieved → `inferred`, same tolerance. This is the
 *    text, one hop only              Jira-initiative-links-the-real-PRD case.
 *
 * Plain PRD text is preserved verbatim, and unsupported links are left in
 * place so the model still sees the source URL.
 */
export async function resolvePrdContext(prd) {
  const source = String(prd || "").trim();
  if (!source) return source;

  const seen = new Set();
  const queue = [];
  const enqueue = (link, depth, origin) => {
    if (!link || depth > MAX_LINK_DEPTH) return;
    const id = linkId(link);
    if (seen.has(id)) return;
    seen.add(id);
    queue.push({ link, depth, origin });
  };

  for (const link of collectLinks(source)) enqueue(link, 0, "explicit");
  // Bare keys only from the text a URL didn't already claim, so
  // ".../browse/ABC-123" isn't also matched as a loose "ABC-123".
  for (const key of detectJiraKeys(source.replace(LINK_RE, " "))) {
    enqueue(classifyAtlassianLink(jiraUrlForKey(key)), 0, "inferred");
  }
  if (!queue.length) return source;

  const resolved = [];
  const skipped = [];
  let attempted = 0;
  for (let i = 0; i < queue.length && resolved.length < MAX_RESOLVED_LINKS && attempted < MAX_FETCH_ATTEMPTS; i++) {
    const { link, depth, origin } = queue[i];
    attempted++;
    let text;
    try {
      text = link.provider === "jira" ? await resolveJira(link) : await resolveConfluence(link);
    } catch (error) {
      if (origin === "explicit") throw error;
      skipped.push(`${link.url} (${error.message})`);
      continue;
    }
    resolved.push(`\n\n--- Retrieved ${link.provider} context from ${link.url} ---\n${text}`);
    for (const nested of collectLinks(text)) enqueue(nested, depth + 1, "inferred");
  }
  if (queue.length > attempted) {
    skipped.push(`${queue.length - attempted} further linked page(s) not fetched (limit ${MAX_RESOLVED_LINKS} found, ${MAX_FETCH_ATTEMPTS} tried)`);
  }
  if (skipped.length) {
    resolved.push(`\n\n--- PRD context not retrieved ---\n${skipped.join("\n")}`);
  }

  const combined = `${source}${resolved.join("")}`.trim();
  if (combined.length > MAX_CONTEXT_CHARS) {
    return `${combined.slice(0, MAX_CONTEXT_CHARS)}\n[PRD context truncated by backend]`;
  }
  return combined;
}
