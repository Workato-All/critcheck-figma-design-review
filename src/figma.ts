const API = "https://api.figma.com";
const MAX_RETRIES = 4;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface FigmaPathStats {
  requests: number;
  totalDurationMs: number;
  retries: number;
  rateLimited: number;
  failed: number;
}

export interface FigmaSlowRequest {
  method: string;
  path: string;
  status: number | null;
  durationMs: number;
  attempts: number;
  retries: number;
  rateLimited: number;
  retryAfterMs: number;
  ok: boolean;
  error?: string;
}

export interface FigmaRequestStats {
  requests: number;
  totalDurationMs: number;
  retries: number;
  rateLimited: number;
  serverErrors: number;
  failed: number;
  timeouts: number;
  retryAfterMs: number;
  maxDurationMs: number;
  slowest: FigmaSlowRequest | null;
  byPath: Record<string, FigmaPathStats>;
}

function emptyRequestStats(): FigmaRequestStats {
  return {
    requests: 0,
    totalDurationMs: 0,
    retries: 0,
    rateLimited: 0,
    serverErrors: 0,
    failed: 0,
    timeouts: 0,
    retryAfterMs: 0,
    maxDurationMs: 0,
    slowest: null,
    byPath: {},
  };
}

function cloneRequestStats(stats: FigmaRequestStats): FigmaRequestStats {
  return {
    ...stats,
    slowest: stats.slowest ? { ...stats.slowest } : null,
    byPath: Object.fromEntries(
      Object.entries(stats.byPath).map(([path, value]) => [path, { ...value }]),
    ),
  };
}

/**
 * Figma reports an oversized node batch as a 400 in some environments and as
 * a 413/414 in others. Keep the check deliberately narrow: malformed ids and
 * other client errors should still surface immediately instead of being
 * retried as if they were a size problem.
 */
export function isOversizedFigmaRequest(error: unknown): boolean {
  const message = String((error as Error)?.message ?? error);
  const status = message.match(/Figma API (\d{3})\b/i)?.[1];
  if (!status || !["400", "413", "414"].includes(status)) return false;
  if (["413", "414"].includes(status)) return true;
  return /(too\s+(?:large|big)|request\s+(?:is\s+)?(?:too\s+(?:large|big)|size)|payload\s+(?:is\s+)?(?:too\s+large|large)|maximum\s+(?:request|payload|node)|exceed(?:ed|s)?\s+(?:the\s+)?(?:maximum|limit)|entity\s+too\s+large)/i.test(
    message,
  );
}

function mergeNodeResponses(responses: any[]): any {
  const first = responses[0] ?? {};
  const nodes = Object.assign({}, ...responses.map((response) => response?.nodes ?? {}));
  return { ...first, nodes };
}

function mergeResponseMaps(entries: any[], field: "styles" | "components"): Record<string, unknown> {
  return Object.assign({}, ...entries.map((entry) => entry?.[field] ?? {}));
}

/** True when a path segment (file key, node id, or version id) contains only safe
 * characters. Semicolons are legal: instance-internal node ids look like
 * "I107:848;107:900" — rejecting them silently breaks node reads and validation.
 * Annotation staging separately rejects a leaf whose type cannot hold an
 * annotation, so the plugin can safely climb to a supported container. */
export function isSafeSegment(value: string): boolean {
  return /^[\w:,;-]+$/.test(value);
}

/** Assert a path segment is safe, so user-supplied values can't break out of the URL path. */
function assertSafeSegment(value: string, label: string): void {
  if (!isSafeSegment(value)) {
    throw new Error(`Invalid ${label}: contains disallowed characters`);
  }
}

/** Validate the fully constructed URL stays on the Figma API over HTTPS —
 * defense against SSRF (CWE-918) if a segment ever slips past validation. */
function assertSafeUrl(urlString: string): void {
  const parsed = new URL(urlString);
  if (parsed.protocol !== "https:") {
    throw new Error(`Only HTTPS is allowed, got: ${parsed.protocol}`);
  }
  if (parsed.hostname !== "api.figma.com") {
    throw new Error(`URL must target api.figma.com, got: ${parsed.hostname}`);
  }
}

/** Per-file endpoints that return library metadata, not document content, so
 * they are exempt from the review-file pin. `/meta` gives the file name;
 * `/variables/published` gives published variable names, keys and types, with
 * no values or modes. Every other per-file read, including
 * `/variables/local` (which carries values), stays pinned. Add exact paths
 * only: no prefixes or wildcards. */
const LIBRARY_METADATA_PATHS: ReadonlySet<string> = new Set(["/meta", "/variables/published"]);

/** Thin Figma REST client. Auth via a backend-provided OAuth Bearer token. */
export class FigmaClient {
  private requestStats = emptyRequestStats();

  constructor(private accessToken: string, private readonly reviewFileKey?: string) {}

  /** The backend selects this key before the model starts. Never let a tool
   * call, pagination link, retry or annotation validation read another file. */
  private assertContentScope(url: URL): void {
    const match = url.pathname.match(/^\/v1\/(files|images)\/([^/]+)(.*)$/);
    if (!match) return;
    // Library metadata stays free: designers use the shared team
    // library, which is a different file. Exact /v1/files suffixes only.
    if (match[1] === "files" && LIBRARY_METADATA_PATHS.has(match[3])) return;
    if (!this.reviewFileKey || !/^[A-Za-z0-9_-]+$/.test(this.reviewFileKey)) {
      throw new Error("A backend-selected FIGMA_REVIEW_FILE_KEY is required for Figma content reads");
    }
    if (decodeURIComponent(match[2]) !== this.reviewFileKey) {
      throw new Error("Figma content reads are restricted to the file selected for this review");
    }
  }

  /** Return request telemetry for the last operation, optionally starting a new
   * measurement window. The snapshot contains paths but never auth headers. */
  getRequestStats(reset = false): FigmaRequestStats {
    const snapshot = cloneRequestStats(this.requestStats);
    if (reset) this.requestStats = emptyRequestStats();
    return snapshot;
  }

  private req(path: string, init?: RequestInit): Promise<any> {
    return this.reqUrl(`${API}${path}`, init);
  }

  private async reqUrl(url: string, init?: RequestInit): Promise<any> {
    assertSafeUrl(url);
    this.assertContentScope(new URL(url));
    // Hard per-request deadline: without one, a hung read of a large file
    // stalls the tool call indefinitely. The deadline covers headers AND body
    // download (a whole-file read streams a large body). Timeouts are NOT
    // retried — retrying a hang multiplies the stall instead of surfacing it.
    const timeoutMs =
      Number(process.env.FIGMA_TIMEOUT_MS) > 0 ? Number(process.env.FIGMA_TIMEOUT_MS) : 180_000;
    try {
      return await this.reqUrlInner(url, timeoutMs, init);
    } catch (e) {
      const name = (e as Error).name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new Error(
          `Figma API request timed out after ${Math.round(timeoutMs / 1000)}s — ${url}. Very large files can be slow: prefer figma_list_frames then per-frame scope:'frame' reads, or raise FIGMA_TIMEOUT_MS.`,
        );
      }
      throw e;
    }
  }

  private async reqUrlInner(url: string, timeoutMs: number, init?: RequestInit): Promise<any> {
    const startedAt = Date.now();
    const method = String(init?.method ?? "GET").toUpperCase();
    const path = new URL(url).pathname;
    let res!: Response;
    let attempts = 0;
    let retries = 0;
    let rateLimited = 0;
    let serverErrors = 0;
    let retryAfterMs = 0;
    try {
      for (let attempt = 0; ; attempt++) {
        attempts = attempt + 1;
        try {
          res = await fetch(url, { // noboost — URL is validated by assertSafeUrl + assertSafeSegment above (SSRF false positive)
            ...init,
            // An API redirect must not bypass the file-key boundary or carry
            // the OAuth header to an unvalidated destination.
            redirect: "error",
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
              Authorization: `Bearer ${this.accessToken}`,
              "Content-Type": "application/json",
              ...(init?.headers ?? {}),
            },
          });
        } catch (error) {
          // Node fetch rejects (rather than returning an HTTP response) for
          // transient socket/DNS resets. Retrying those brief failures makes a
          // annotation batch robust; explicit deadlines remain non-retriable so a
          // hung large-file request cannot multiply its wall-clock cost.
          const name = (error as Error)?.name;
          if (["TimeoutError", "AbortError"].includes(name) || attempt >= MAX_RETRIES) throw error;
          retries++;
          const waitMs = Math.min(800, 100 * 2 ** attempt);
          retryAfterMs += waitMs;
          await sleep(waitMs);
          continue;
        }

        // Retry on rate-limit (429) and transient server errors (5xx) with backoff.
        const transient = res.status === 429 || (res.status >= 500 && res.status < 600);
        if (res.status === 429) rateLimited++;
        else if (res.status >= 500 && res.status < 600) serverErrors++;
        if (transient && attempt < MAX_RETRIES) {
          retries++;
          const retryAfter = Number(res.headers.get("retry-after"));
          const waitMs =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? retryAfter * 1000
              : Math.min(8000, 500 * 2 ** attempt);
          retryAfterMs += waitMs;
          await sleep(waitMs);
          continue;
        }
        break;
      }

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Figma API ${res.status} ${res.statusText} — ${url}${body ? ` — ${body.slice(0, 300)}` : ""}`,
        );
      }
      // DELETE and some endpoints return an empty body; parse defensively.
      const text = await res.text();
      const parsed = text ? JSON.parse(text) : {};
      this.recordRequest({
        method,
        path,
        status: res.status,
        durationMs: Date.now() - startedAt,
        attempts,
        retries,
        rateLimited,
        serverErrors,
        retryAfterMs,
        ok: true,
      });
      return parsed;
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      const errorText = String((error as Error)?.message ?? error);
      const timedOut = ["TimeoutError", "AbortError"].includes((error as Error)?.name);
      this.recordRequest({
        method,
        path,
        status: res?.status ?? null,
        durationMs,
        attempts,
        retries,
        rateLimited,
        serverErrors,
        retryAfterMs,
        ok: false,
        timedOut,
        error: errorText.slice(0, 240),
      });
      throw error;
    }
  }

  private recordRequest(metric: {
    method: string;
    path: string;
    status: number | null;
    durationMs: number;
    attempts: number;
    retries: number;
    rateLimited: number;
    serverErrors: number;
    retryAfterMs: number;
    ok: boolean;
    timedOut?: boolean;
    error?: string;
  }): void {
    const stats = this.requestStats;
    stats.requests++;
    stats.totalDurationMs += metric.durationMs;
    stats.retries += metric.retries;
    stats.rateLimited += metric.rateLimited;
    stats.serverErrors += metric.serverErrors;
    if (!metric.ok) stats.failed++;
    if (metric.timedOut) stats.timeouts++;
    stats.retryAfterMs += metric.retryAfterMs;

    const pathStats = (stats.byPath[`${metric.method} ${metric.path}`] ??= {
      requests: 0,
      totalDurationMs: 0,
      retries: 0,
      rateLimited: 0,
      failed: 0,
    });
    pathStats.requests++;
    pathStats.totalDurationMs += metric.durationMs;
    pathStats.retries += metric.retries;
    pathStats.rateLimited += metric.rateLimited;
    if (!metric.ok) pathStats.failed++;

    if (metric.durationMs >= stats.maxDurationMs) {
      stats.maxDurationMs = metric.durationMs;
      stats.slowest = {
        method: metric.method,
        path: metric.path,
        status: metric.status,
        durationMs: metric.durationMs,
        attempts: metric.attempts,
        retries: metric.retries,
        rateLimited: metric.rateLimited,
        retryAfterMs: metric.retryAfterMs,
        ok: metric.ok,
        ...(metric.error ? { error: metric.error } : {}),
      };
    }

    if (metric.durationMs >= 5000 || metric.rateLimited || !metric.ok) {
      console.warn(
        `[figma] ${metric.method} ${metric.path} ${metric.ok ? "ok" : "failed"} ` +
          `${metric.durationMs}ms, attempts=${metric.attempts}, retries=${metric.retries}, ` +
          `429s=${metric.rateLimited}, retryAfter=${metric.retryAfterMs}ms` +
          (metric.error ? ` — ${metric.error}` : ""),
      );
    }
  }

  /** Follow `pagination.next_page` links, merging the named array field across
   * pages. Version history can page, and reading only the first page would make
   * a `since:` baseline silently miss an older checkpoint. Capped to avoid a
   * pathological loop. */
  private async paginated(path: string, field: string, maxPages = 20): Promise<any> {
    let res = await this.req(path);
    const merged = [...(res[field] ?? [])];
    let pages = 1;
    let next = res.pagination?.next_page;
    while (typeof next === "string" && next && pages < maxPages) {
      res = await this.reqUrl(next);
      merged.push(...(res[field] ?? []));
      pages++;
      next = res.pagination?.next_page;
    }
    return { ...res, [field]: merged };
  }

  /** Current user — used by figma_status to validate the token. */
  me(): Promise<any> {
    return this.req("/v1/me");
  }

  /** Whole-file document tree. Optional depth caps how deep the tree is returned;
   * optional version id (from getVersions) reads the file as it was at that version. */
  getFile(key: string, depth?: number, version?: string): Promise<any> {
    assertSafeSegment(key, "file key");
    const params = new URLSearchParams();
    if (depth) params.set("depth", String(depth));
    if (version) {
      assertSafeSegment(version, "version id");
      params.set("version", version);
    }
    const q = params.toString();
    return this.req(`/v1/files/${encodeURIComponent(key)}${q ? `?${q}` : ""}`);
  }

  /** Version history for a file, newest first (all pages — a `since:` baseline
   * may be older than page one). Each entry: id, created_at, label, description, user. */
  getVersions(key: string): Promise<any> {
    assertSafeSegment(key, "file key");
    return this.paginated(`/v1/files/${encodeURIComponent(key)}/versions`, "versions");
  }

  /** A specific node subtree, with automatic recovery for oversized batches. */
  async getNodes(key: string, ids: string[], depth?: number): Promise<any> {
    assertSafeSegment(key, "file key");
    ids.forEach((id) => assertSafeSegment(id, "node id"));
    return this.getNodesChunked(key, ids, depth);
  }

  private async getNodesChunked(key: string, ids: string[], depth?: number): Promise<any> {
    try {
      return await this.getNodesOnce(key, ids, depth);
    } catch (error) {
      if (ids.length === 0 || !isOversizedFigmaRequest(error)) throw error;

      if (ids.length <= 1) {
        return this.expandOversizedNode(key, ids[0], depth, error);
      }

      const midpoint = Math.ceil(ids.length / 2);
      console.warn(
        `[figma] node request was too large; retrying as ${midpoint} + ${ids.length - midpoint} nodes`,
      );
      const left = await this.getNodesChunked(key, ids.slice(0, midpoint), depth);
      const right = await this.getNodesChunked(key, ids.slice(midpoint), depth);
      return mergeNodeResponses([left, right]);
    }
  }

  private async getNodesOnce(key: string, ids: string[], depth?: number): Promise<any> {
    const params = new URLSearchParams({ ids: ids.join(",") });
    if (depth) params.set("depth", String(depth));
    return this.req(`/v1/files/${encodeURIComponent(key)}/nodes?${params.toString()}`);
  }

  /**
   * A single SECTION/FRAME can itself exceed Figma's response limit. In that
   * case a batch split cannot make progress, so fetch the root shallowly,
   * fetch its direct children as independent areas, and graft those complete
   * children back onto the root. Descendant requests use the same chunking
   * path, so very large children are handled recursively as well.
   */
  private async expandOversizedNode(
    key: string,
    id: string,
    depth: number | undefined,
    originalError: unknown,
  ): Promise<any> {
    console.warn(`[figma] node ${id} was too large; retrying its direct children as smaller areas`);
    let shallow;
    try {
      shallow = await this.getNodesOnce(key, [id], 1);
    } catch {
      // The original full-read error is the most useful one if even the
      // shallow root cannot be fetched (for example, a malformed node id).
      throw originalError;
    }

    const rootEntry = shallow.nodes?.[id];
    const root = rootEntry?.document;
    const children = Array.isArray(root?.children) ? root.children : [];
    const childIds: string[] = [];
    for (const child of children as any[]) {
      if (typeof child?.id === "string" && child.id.length > 0 && !childIds.includes(child.id)) {
        childIds.push(child.id);
      }
    }
    if (!childIds.length) throw originalError;

    const childDepth = depth === undefined ? undefined : Math.max(1, depth - 1);
    const fetched = await this.getNodesChunked(key, childIds, childDepth);
    const childEntries = fetched.nodes ?? {};
    const completeChildren = children.map((child: any) =>
      childEntries[child.id]?.document ?? child,
    );
    const metadataEntries = [rootEntry, ...childIds.map((childId) => childEntries[childId])];
    const completeRootEntry = {
      ...rootEntry,
      document: { ...root, children: completeChildren },
      styles: mergeResponseMaps(metadataEntries, "styles"),
      components: mergeResponseMaps(metadataEntries, "components"),
    };
    return {
      ...shallow,
      nodes: { ...shallow.nodes, [id]: completeRootEntry },
    };
  }

  /** Render nodes to images. Returns { err, images: { nodeId: url } }. */
  getImages(
    key: string,
    ids: string[],
    opts?: { format?: string; scale?: number },
  ): Promise<any> {
    assertSafeSegment(key, "file key");
    ids.forEach((id) => assertSafeSegment(id, "node id"));
    const format = opts?.format ?? "png";
    if (!["png", "jpg", "svg", "pdf"].includes(format)) {
      throw new Error(`Invalid image format: ${format}`);
    }
    const params = new URLSearchParams({
      ids: ids.join(","),
      format,
      scale: String(opts?.scale ?? 2),
    });
    return this.req(`/v1/images/${encodeURIComponent(key)}?${params.toString()}`);
  }

  /** Local variables (Enterprise; requires file_variables:read). May 403 otherwise. */
  getLocalVariables(key: string): Promise<any> {
    assertSafeSegment(key, "file key");
    return this.req(`/v1/files/${encodeURIComponent(key)}/variables/local`);
  }

  /** Variables this file publishes as a library (Enterprise). Lets names resolve
   * for tokens used elsewhere that originate here; merged with local on read.
   * Library metadata (names/types, no values), so it is not pinned to the
   * review file: see LIBRARY_METADATA_PATHS. */
  getPublishedVariables(key: string): Promise<any> {
    assertSafeSegment(key, "file key");
    return this.req(`/v1/files/${encodeURIComponent(key)}/variables/published`);
  }

  /** Published-component metadata by component key — its `meta.file_key` says
   * which library file the component lives in. 404s for unpublished/no-access. */
  getComponent(key: string): Promise<any> {
    assertSafeSegment(key, "component key");
    return this.req(`/v1/components/${encodeURIComponent(key)}`);
  }

  /** Lightweight file metadata (name, folder, …) without the document tree —
   * used to resolve a component's library name from its file key. */
  getFileMeta(key: string): Promise<any> {
    assertSafeSegment(key, "file key");
    return this.req(`/v1/files/${encodeURIComponent(key)}/meta`);
  }

}
