#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import dotenv from "dotenv";
import { FigmaClient } from "./figma.js";
import { DEFAULT_SCREENSHOT_IMAGES, MAX_SCREENSHOT_IMAGES, MAX_SCREENSHOT_SCALE, downloadRenderImages } from "./render-download.js";
import { normalizeFigmaNodeId, parseFigmaUrl } from "./url.js";
import {
  findCanvasContaining,
  findNode,
  findPath,
  hydrateSectionChildren,
  listFrames,
  listSections,
  RENDERABLE_FRAME_TYPES,
  simplifyPage,
} from "./simplify.js";
import { diffPages, snapshotPage } from "./diff.js";
import { buildPrototypeGraph } from "./prototype.js";
import { readPrototypeCanvas } from "./prototype-fetch.js";
import { annotateComponentLibraries } from "./libraries.js";
import {
  buildCopyInventory,
  sliceCopyInventoryScope,
} from "./copy-inventory.js";
import { buildFlowInventory } from "./flow-inventory.js";
import { buildSimplifyInventory } from "./simplify-inventory.js";
import { buildStateInventory } from "./state-inventory.js";
import {
  annotationCategoryFromChecks,
  REVIEW_CATEGORIES,
  stageAnnotations,
} from "./annotations.js";
import type { EvidenceScope, FigmaNode, ResolveContext } from "./types.js";

// Load .env from cwd and from the package root (so it works regardless of cwd).
const here = dirname(fileURLToPath(import.meta.url));
dotenv.config();
dotenv.config({ path: join(here, "..", ".env") });

const TOKEN = process.env.FIGMA_OAUTH_ACCESS_TOKEN;
if (!TOKEN) {
  console.error(
    "[critcheck] WARNING: FIGMA_OAUTH_ACCESS_TOKEN not set — the backend must connect Figma OAuth before review tools can read.",
  );
}
const client = TOKEN ? new FigmaClient(TOKEN, process.env.FIGMA_REVIEW_FILE_KEY) : null;
const COPY_SCOPE_CACHE_TTL_MS = 20 * 60_000;
const COPY_SCOPE_CACHE_MAX_ROOTS = 4;
const evidenceScopeCache = new Map<string, Array<{ at: number; scope: EvidenceScope }>>();
function requireClient(): FigmaClient {
  if (!client) {
    throw new Error(
      "FIGMA_OAUTH_ACCESS_TOKEN is not set. Connect Figma OAuth in the CritCheck backend before starting a review.",
    );
  }
  return client;
}

function cachedEvidenceScope(fileKey: string, id: string, depth?: number): EvidenceScope | null {
  if (depth !== undefined) return null;
  const now = Date.now();
  const live = (evidenceScopeCache.get(fileKey) ?? []).filter(
    (entry) => now - entry.at < COPY_SCOPE_CACHE_TTL_MS,
  );
  evidenceScopeCache.set(fileKey, live);
  // Newest and smallest matching root first. A later focused read should beat
  // an older page-sized root when both contain the target.
  for (const entry of [...live].reverse()) {
    const sliced = sliceCopyInventoryScope(entry.scope, id);
    if (sliced) return sliced;
  }
  return null;
}

function rememberEvidenceScope(fileKey: string, scope: EvidenceScope): void {
  if (scope.depthLimited || (scope.truncated ?? 0) > 0) return;
  const existing = (evidenceScopeCache.get(fileKey) ?? []).filter(
    (entry) => entry.scope.id !== scope.id,
  );
  existing.push({ at: Date.now(), scope });
  evidenceScopeCache.set(fileKey, existing.slice(-COPY_SCOPE_CACHE_MAX_ROOTS));
}

const server = new McpServer({ name: "critcheck", version: "1.0.0" });

/** Fetch and graft section subtrees onto a shallow-read canvas so frames inside
 * sections become visible. Iterates: a depth-capped fetch of a section can stop
 * at a NESTED section boundary, so keep hydrating any section that still has no
 * children until none are left (bounded rounds; genuinely-empty sections are
 * only tried once). One nodes call per round, only when sections exist. */
async function hydrateSections(c: FigmaClient, fileKey: string, canvas: FigmaNode, depth: number): Promise<void> {
  const attempted = new Set<string>();
  for (let round = 0; round < 4; round++) {
    const ids: string[] = [];
    const collect = (n: FigmaNode) => {
      for (const child of n.children ?? []) {
        if (child.type === "SECTION" && !child.children?.length && !attempted.has(child.id)) {
          ids.push(child.id);
        }
        collect(child);
      }
    };
    collect(canvas);
    if (ids.length === 0) return;
    ids.forEach((id) => attempted.add(id));
    const r = await c.getNodes(fileKey, ids, depth);
    const docs: Record<string, FigmaNode | undefined> = {};
    for (const id of ids) docs[id] = r.nodes?.[id]?.document as FigmaNode | undefined;
    hydrateSectionChildren(canvas, docs);
  }
}

// --- figma_status (OAuth self-check) ---
server.tool(
  "figma_status",
  "Check that the backend-provided Figma OAuth access token works. Returns the authenticated user.",
  {},
  async () => {
    const me = await requireClient().me();
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            { ok: true, user: me.email ?? me.handle ?? me.id, auth: "oauth" },
            null,
            2,
          ),
        },
      ],
    };
  },
);

// --- figma_list_frames (Phase 1a — cheap index for tiered review) ---
server.tool(
  "figma_list_frames",
  "List the frames ('screens') on a Figma page as a lightweight index — id, name, type, box, and direct child count — without reading any node detail. Sections are indexed through: frames INSIDE a section are listed individually with `section` attribution, and the page's sections are summarized in `sections`. If the URL's node-id is a section (or a frame), the index is scoped to it and `scopedTo` is set — use a section URL to plan a review of just that area. Use this FIRST on a multi-frame design to plan coverage, triage which screens need a deep pass, and group repeated/duplicate screens before reading them. Cheap: shallow reads only.",
  {
    url: z.string().describe("Figma file/page/frame/section URL"),
  },
  async ({ url }) => {
    const c = requireClient();
    const { fileKey, nodeId } = parseFigmaUrl(url);
    const file = await c.getFile(fileKey, 2);
    const canvases: FigmaNode[] = file.document?.children ?? [];
    const canvas = (nodeId ? findCanvasContaining(canvases, nodeId) : null) ?? canvases[0] ?? null;
    if (!canvas) throw new Error(`No pages found in file ${fileKey}.`);
    // depth 2 relative to the section = its frames + their children, so the
    // frames' childCount stays accurate.
    await hydrateSections(c, fileKey, canvas, 2);

    let frames = listFrames(canvas);
    let sections = listSections(canvas);

    // A node-id pointing at a section or frame scopes the index to it. A link
    // to a NESTED node (a layer selected inside a frame — a very common way to
    // copy a Figma link) resolves UP to its containing indexed frame instead of
    // returning an empty index; `scopedTo.resolvedFrom` records the requested node.
    let scopedTo: { id: string; name: string; type: string; resolvedFrom?: { id: string; name: string; type: string } } | null = null;
    let scopeWarning: string | null = null;
    if (nodeId && nodeId !== canvas.id) {
      const target = findNode(canvas, nodeId);
      if (target?.type === "SECTION") {
        scopedTo = { id: target.id, name: target.name, type: target.type };
        // Membership includes nested sections: collect every section id under the target.
        const idSet = new Set<string>();
        const collect = (n: FigmaNode) => {
          if (n.type === "SECTION") idSet.add(n.id);
          for (const child of n.children ?? []) collect(child);
        };
        collect(target);
        frames = frames.filter((f) => (f.section && idSet.has(f.section.id)) || f.id === target.id);
        sections = sections.filter((s) => idSet.has(s.id));
      } else if (target) {
        const listed = new Set(frames.map((f) => f.id));
        if (listed.has(target.id)) {
          scopedTo = { id: target.id, name: target.name, type: target.type };
          frames = frames.filter((f) => f.id === target.id);
        } else {
          // Nested node — scope to the deepest indexed frame on its ancestor path.
          const path = findPath(canvas, target.id) ?? [];
          const container = [...path].reverse().find((n) => listed.has(n.id));
          if (container) {
            scopedTo = {
              id: container.id,
              name: container.name,
              type: container.type,
              resolvedFrom: { id: target.id, name: target.name, type: target.type },
            };
            frames = frames.filter((f) => f.id === container.id);
          } else {
            scopeWarning = `node-id ${nodeId} ("${target.name}") is not inside any indexed frame — showing the whole page.`;
          }
        }
      } else {
        // Not found at this index depth (deeply nested layer) — say so instead
        // of silently returning the whole page as if the link had no node-id.
        scopeWarning = `node-id ${nodeId} was not found at the index's read depth — showing the whole page. If you meant one frame, use figma_read_page scope:'frame' with that URL, or link the frame itself.`;
      }
    }

    const payload = {
      fileKey,
      page: { id: canvas.id, name: canvas.name },
      ...(scopedTo ? { scopedTo } : {}),
      ...(scopeWarning ? { scopeWarning } : {}),
      sectionCount: sections.length,
      sections,
      frameCount: frames.length,
      frames,
    };
    return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
  },
);

// --- figma_read_copy_inventory (copy-specific single-read architecture) ---
server.tool(
  "figma_read_copy_inventory",
  "Read one or more coherent Figma scope roots (prefer a SECTION id from figma_list_frames) and return a compact, loss-aware inventory for Copy check. Every visible non-loose text occurrence is counted. Exact repeated strings are stored once with bounded node/frame anchors. Designer-authored local/overridden text is in authoredStrings. Because Figma REST can miss nested text overrides, rare instance strings (default <=3 occurrences) are retained in instanceSpecificStrings as review candidates. Repeated component defaults are isolated in componentContextStrings: never lint one in isolation, but use them as comparison evidence for cross-frame terminology drift or a glossary-backed canonical mismatch. mechanicalSignals deterministically surfaces candidate generic labels, case variants, and status-term variants; these are leads to verify, never automatic findings. Repeated defaults and signals do not make awkward placeholder/default prose critique surface. Ancestor annotations travel with occurrences. summary.complete is false if a safety cap hid nodes. Use this once after scope resolution instead of repeatedly calling figma_read_page for each frame; screenshots still ground any finding before posting.",
  {
    url: z.string().describe("Figma file URL; node-id is optional because scopeNodeIds are authoritative"),
    scopeNodeIds: z
      .array(z.string())
      .min(1)
      .max(50)
      .describe("One or more coherent SECTION/FRAME roots from figma_list_frames; a section is preferred"),
    depth: z.number().int().positive().optional().describe("Optional REST tree depth"),
    maxNodesPerScope: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe("Local traversal safety cap per scope root (default 20000)"),
    maxOccurrencesPerString: z
      .number()
      .int()
      .positive()
      .max(100)
      .optional()
      .describe("Anchor examples retained for one exact repeated string (default 4); all occurrences are still counted"),
    maxInstanceSpecificOccurrences: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe("Instance strings occurring at most this often stay review candidates because REST may omit nested text overrides (default 3)"),
  },
  async ({ url, scopeNodeIds, depth, maxNodesPerScope, maxOccurrencesPerString, maxInstanceSpecificOccurrences }) => {
    const c = requireClient();
    const { fileKey } = parseFigmaUrl(url);
    const ids = [...new Set(scopeNodeIds.map(normalizeFigmaNodeId))];
    const scopesById = new Map<string, EvidenceScope>();
    const errors: Array<{ id: string; error: string }> = [];
    const cacheHits: string[] = [];
    const toFetch: string[] = [];
    for (const id of ids) {
      const cached = cachedEvidenceScope(fileKey, id, depth);
      if (cached) {
        scopesById.set(id, cached);
        cacheHits.push(id);
      } else {
        toFetch.push(id);
      }
    }
    const response = toFetch.length ? await c.getNodes(fileKey, toFetch, depth) : { nodes: {} };
    for (const id of toFetch) {
      const entry = response.nodes?.[id];
      if (!entry?.document) {
        errors.push({ id, error: `Node ${id} not found in file ${fileKey}.` });
        continue;
      }
      const doc = entry.document as FigmaNode;
      const ctx: ResolveContext = {
        styles: entry.styles ?? {},
        variables: {},
        components: entry.components ?? {},
      };
      const { nodes, summary } = simplifyPage(
        doc,
        { includeHidden: false, collapseVectors: true, maxNodes: maxNodesPerScope ?? 20000 },
        ctx,
      );
      summary.excludedComponents = await annotateComponentLibraries(c, nodes, ctx.components);
      const resolved = { id: doc.id, name: doc.name, nodes, truncated: summary.truncated ?? 0, depthLimited: depth !== undefined };
      scopesById.set(id, resolved);
      rememberEvidenceScope(fileKey, resolved);
    }
    const scopes = ids.flatMap((id) => {
      const scope = scopesById.get(id);
      return scope ? [scope] : [];
    });
    const inventory = buildCopyInventory(
      scopes,
      maxOccurrencesPerString ?? 4,
      maxInstanceSpecificOccurrences ?? 3,
    );
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          fileKey,
          requestedScopes: ids,
          resolvedScopes: scopes.map(({ id, name }) => ({ id, name })),
          cache: { hits: cacheHits, fetched: toFetch },
          errors,
          ...inventory,
        }),
      }],
    };
  },
);

// --- figma_read_flow_inventory (focused Flow single-context architecture) ---
server.tool(
  "figma_read_flow_inventory",
  "Scan one or more coherent Figma SECTION/FRAME roots and return compact Flow & hierarchy evidence without paint/token/vector payloads. detail:'index' scans every visible node but returns a screen index with bounded text/control previews plus every annotation; use it once on the section root. It also surfaces candidate-only enabled-action/blocking-copy contradictions, terminal-redaction states whose persistent navigation chrome needs leak verification, blocked-recovery states, destructive confirmations with differing consequence promises, and broader consequence-sensitive families for comparison; none are automatic findings. Then call detail:'full' at most once with all chosen frame ids (12 maximum): complete cached subtrees are sliced from the root without another Figma network read. Full detail keeps every visible string with anchors/authorship, interaction-like component variants, boxes, and annotations. Component labels, state words, numeric mock data, missing prototype edges, and canvas adjacency are never automatic findings. summary.complete:false requires a higher-cap reread before judgment.",
  {
    url: z.string().describe("Figma file URL; node-id is optional because scopeNodeIds are authoritative"),
    scopeNodeIds: z
      .array(z.string())
      .min(1)
      .max(50)
      .describe("For detail:index pass one coherent SECTION root. For detail:full pass all chosen FRAME ids together (12 maximum in focused Flow)."),
    detail: z
      .enum(["index", "full"])
      .optional()
      .describe("Compact all-screen index (default) or complete details for the chosen cached scopes"),
    depth: z.number().int().positive().optional().describe("Optional REST tree depth"),
    maxNodesPerScope: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe("Local traversal safety cap per scope root (default 20000)"),
    maxOccurrencesPerString: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe("Anchor examples retained per repeated string (default 2); all occurrences are counted"),
  },
  async ({ url, scopeNodeIds, detail, depth, maxNodesPerScope, maxOccurrencesPerString }) => {
    const c = requireClient();
    const { fileKey } = parseFigmaUrl(url);
    const ids = [...new Set(scopeNodeIds.map(normalizeFigmaNodeId))];
    if ((detail ?? "index") === "full" && ids.length > 12) {
      throw new Error("focused Flow full detail accepts at most 12 frame ids");
    }
    const scopesById = new Map<string, EvidenceScope>();
    const errors: Array<{ id: string; error: string }> = [];
    const cacheHits: string[] = [];
    const toFetch: string[] = [];
    for (const id of ids) {
      const cached = cachedEvidenceScope(fileKey, id, depth);
      if (cached) {
        scopesById.set(id, cached);
        cacheHits.push(id);
      } else {
        toFetch.push(id);
      }
    }
    const response = toFetch.length ? await c.getNodes(fileKey, toFetch, depth) : { nodes: {} };
    for (const id of toFetch) {
      const entry = response.nodes?.[id];
      if (!entry?.document) {
        errors.push({ id, error: `Node ${id} not found in file ${fileKey}.` });
        continue;
      }
      const doc = entry.document as FigmaNode;
      const ctx: ResolveContext = {
        styles: entry.styles ?? {},
        variables: {},
        components: entry.components ?? {},
      };
      const { nodes, summary } = simplifyPage(
        doc,
        { includeHidden: false, collapseVectors: true, maxNodes: maxNodesPerScope ?? 20000 },
        ctx,
      );
      summary.excludedComponents = await annotateComponentLibraries(c, nodes, ctx.components);
      const resolved: EvidenceScope = {
        id: doc.id,
        name: doc.name,
        nodes,
        truncated: summary.truncated ?? 0,
        depthLimited: depth !== undefined,
      };
      scopesById.set(id, resolved);
      rememberEvidenceScope(fileKey, resolved);
    }
    const scopes = ids.flatMap((id) => {
      const scope = scopesById.get(id);
      return scope ? [scope] : [];
    });
    const inventory = buildFlowInventory(
      scopes,
      detail ?? "index",
      maxOccurrencesPerString ?? 2,
    );
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          fileKey,
          requestedScopes: ids,
          resolvedScopes: scopes.map(({ id, name }) => ({ id, name })),
          cache: { hits: cacheHits, fetched: toFetch },
          errors,
          ...inventory,
        }),
      }],
    };
  },
);

// --- figma_read_simplify_inventory (focused Simplify single-context architecture) ---
server.tool(
  "figma_read_simplify_inventory",
  "Scan one coherent Figma SECTION and return compact Simplify evidence without paint/token/vector payloads. detail:'index' scans every visible node but returns a bounded screen/action/input index plus every annotation and candidate-only signals for duplicate actions, repeated input, one-field steps, and visible advanced controls. Use it once on the section root. Then call detail:'full' at most once with all chosen frame ids (12 maximum): complete cached subtrees are sliced from the root without another Figma network read. Signals are not automatic findings; visually verify them and preserve safety, recovery, reversibility, essential capability, and distinct actions. summary.complete:false requires a higher-cap reread before judgment.",
  {
    url: z.string().describe("Figma file URL; node-id is optional because scopeNodeIds are authoritative"),
    scopeNodeIds: z
      .array(z.string())
      .min(1)
      .max(50)
      .describe("For detail:index pass one coherent SECTION root. For detail:full pass all chosen FRAME ids together (12 maximum in focused Simplify)."),
    detail: z
      .enum(["index", "full"])
      .optional()
      .describe("Compact all-screen index (default) or complete details for the chosen cached scopes"),
    depth: z.number().int().positive().optional().describe("Optional REST tree depth"),
    maxNodesPerScope: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe("Local traversal safety cap per scope root (default 20000)"),
    maxOccurrencesPerString: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe("Anchor examples retained per repeated string (default 2); all occurrences are counted"),
  },
  async ({ url, scopeNodeIds, detail, depth, maxNodesPerScope, maxOccurrencesPerString }) => {
    const c = requireClient();
    const { fileKey } = parseFigmaUrl(url);
    const ids = [...new Set(scopeNodeIds.map(normalizeFigmaNodeId))];
    if ((detail ?? "index") === "full" && ids.length > 12) {
      throw new Error("focused Simplify full detail accepts at most 12 frame ids");
    }
    const scopesById = new Map<string, EvidenceScope>();
    const errors: Array<{ id: string; error: string }> = [];
    const cacheHits: string[] = [];
    const toFetch: string[] = [];
    for (const id of ids) {
      const cached = cachedEvidenceScope(fileKey, id, depth);
      if (cached) {
        scopesById.set(id, cached);
        cacheHits.push(id);
      } else {
        toFetch.push(id);
      }
    }
    const response = toFetch.length ? await c.getNodes(fileKey, toFetch, depth) : { nodes: {} };
    for (const id of toFetch) {
      const entry = response.nodes?.[id];
      if (!entry?.document) {
        errors.push({ id, error: `Node ${id} not found in file ${fileKey}.` });
        continue;
      }
      const doc = entry.document as FigmaNode;
      const ctx: ResolveContext = {
        styles: entry.styles ?? {},
        variables: {},
        components: entry.components ?? {},
      };
      const { nodes, summary } = simplifyPage(
        doc,
        { includeHidden: false, collapseVectors: true, maxNodes: maxNodesPerScope ?? 20000 },
        ctx,
      );
      summary.excludedComponents = await annotateComponentLibraries(c, nodes, ctx.components);
      const resolved: EvidenceScope = {
        id: doc.id,
        name: doc.name,
        nodes,
        truncated: summary.truncated ?? 0,
        depthLimited: depth !== undefined,
      };
      scopesById.set(id, resolved);
      rememberEvidenceScope(fileKey, resolved);
    }
    const scopes = ids.flatMap((id) => {
      const scope = scopesById.get(id);
      return scope ? [scope] : [];
    });
    const inventory = buildSimplifyInventory(
      scopes,
      detail ?? "index",
      maxOccurrencesPerString ?? 2,
    );
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          fileKey,
          requestedScopes: ids,
          resolvedScopes: scopes.map(({ id, name }) => ({ id, name })),
          cache: { hits: cacheHits, fetched: toFetch },
          errors,
          ...inventory,
        }),
      }],
    };
  },
);

// --- figma_read_state_inventory (focused State single-context architecture) ---
server.tool(
  "figma_read_state_inventory",
  "Scan one coherent Figma SECTION and return compact State-check evidence without paint/token/vector payloads. detail:'index' scans every visible node, separates small rule/spec blocks from screens, groups likely drawn-state families, and surfaces candidate-only state markers for partial/failure, external handoff, destructive confirmation, validation, and loading evidence. Use it once on the section root. Then call detail:'full' at most once with all chosen frame ids (12 maximum): complete cached subtrees are sliced from the root without another Figma network read. Signals never prove a state is owed or missing; source applicability from a rule, annotation, PRD, prototype edge, or visible authored path, and visually verify findings. summary.complete:false requires a higher-cap reread before judgment.",
  {
    url: z.string().describe("Figma file URL; node-id is optional because scopeNodeIds are authoritative"),
    scopeNodeIds: z
      .array(z.string())
      .min(1)
      .max(50)
      .describe("For detail:index pass one coherent SECTION root. For detail:full pass all chosen FRAME ids together (12 maximum in focused State)."),
    detail: z
      .enum(["index", "full"])
      .optional()
      .describe("Compact all-screen index (default) or complete details for the chosen cached scopes"),
    depth: z.number().int().positive().optional().describe("Optional REST tree depth"),
    maxNodesPerScope: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe("Local traversal safety cap per scope root (default 20000)"),
    maxOccurrencesPerString: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe("Anchor examples retained per repeated string (default 2); all occurrences are counted"),
  },
  async ({ url, scopeNodeIds, detail, depth, maxNodesPerScope, maxOccurrencesPerString }) => {
    const c = requireClient();
    const { fileKey } = parseFigmaUrl(url);
    const ids = [...new Set(scopeNodeIds.map(normalizeFigmaNodeId))];
    if ((detail ?? "index") === "full" && ids.length > 12) {
      throw new Error("focused State full detail accepts at most 12 frame ids");
    }
    const scopesById = new Map<string, EvidenceScope>();
    const errors: Array<{ id: string; error: string }> = [];
    const cacheHits: string[] = [];
    const toFetch: string[] = [];
    for (const id of ids) {
      const cached = cachedEvidenceScope(fileKey, id, depth);
      if (cached) {
        scopesById.set(id, cached);
        cacheHits.push(id);
      } else {
        toFetch.push(id);
      }
    }
    const response = toFetch.length ? await c.getNodes(fileKey, toFetch, depth) : { nodes: {} };
    for (const id of toFetch) {
      const entry = response.nodes?.[id];
      if (!entry?.document) {
        errors.push({ id, error: `Node ${id} not found in file ${fileKey}.` });
        continue;
      }
      const doc = entry.document as FigmaNode;
      const ctx: ResolveContext = {
        styles: entry.styles ?? {},
        variables: {},
        components: entry.components ?? {},
      };
      const { nodes, summary } = simplifyPage(
        doc,
        { includeHidden: false, collapseVectors: true, maxNodes: maxNodesPerScope ?? 20000 },
        ctx,
      );
      summary.excludedComponents = await annotateComponentLibraries(c, nodes, ctx.components);
      const resolved: EvidenceScope = {
        id: doc.id,
        name: doc.name,
        nodes,
        truncated: summary.truncated ?? 0,
        depthLimited: depth !== undefined,
      };
      scopesById.set(id, resolved);
      rememberEvidenceScope(fileKey, resolved);
    }
    const scopes = ids.flatMap((id) => {
      const scope = scopesById.get(id);
      return scope ? [scope] : [];
    });
    const inventory = buildStateInventory(
      scopes,
      detail ?? "index",
      maxOccurrencesPerString ?? 2,
    );
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({
          fileKey,
          requestedScopes: ids,
          resolvedScopes: scopes.map(({ id, name }) => ({ id, name })),
          cache: { hits: cacheHits, fetched: toFetch },
          errors,
          ...inventory,
        }),
      }],
    };
  },
);

// --- figma_read_prototype (shared flow evidence for UX/Simplify/audit) ---
server.tool(
  "figma_read_prototype",
  "Read the prototype interaction graph for the page containing a Figma URL, scoped to the URL's SECTION/FRAME node when one is present. Large pages are read through a shallow page listing plus chunked page-root node requests, so an oversized whole-file response is split internally instead of failing the graph. Returns named flow starts, element-level triggers/actions, destinations (including destinations outside the scope), scoped reachable/unreachable screens, branching count, and scoped screens with no outgoing transition. This is evidence, not an automatic defect list: a screen with no outgoing transition may be an intentional terminal state, and zero encoded connections is not proof of a broken flow. Call once for Flow review, Simplify, relevant State checks, and Pre-handoff; reuse the graph instead of inferring flow from canvas adjacency.",
  {
    url: z.string().describe("Figma file/page/frame/prototype URL"),
  },
  async ({ url }) => {
    const c = requireClient();
    const { fileKey, nodeId } = parseFigmaUrl(url);
    const pageRead = await readPrototypeCanvas(c, fileKey, nodeId);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              fileKey,
              page: { id: pageRead.canvas.id, name: pageRead.canvas.name },
              scope: nodeId ? { nodeId } : { page: true },
              prototypeRead: {
                strategy: pageRead.strategy,
                pagesConsidered: pageRead.pagesConsidered,
                requestedNodeFound: pageRead.requestedNodeFound,
              },
              prototype: buildPrototypeGraph(pageRead.canvas, nodeId),
            },
            null,
            2,
          ),
        },
      ],
    };
  },
);

// --- figma_list_versions (Phase 1b — pick a baseline for a change-scoped review) ---
server.tool(
  "figma_list_versions",
  "List a Figma file's version history (newest first): id, label, description, user, created_at. Use this to pick the BASELINE for figma_diff when a review should cover only what the designer changed — e.g. the named version at hand-off, or the last version before the designer's edit session. Named (labelled) versions are explicit designer checkpoints; prefer them when one matches the review context.",
  {
    url: z.string().describe("Figma file/page/frame URL"),
    limit: z.number().int().positive().optional().describe("Max versions to return (default 30)"),
  },
  async ({ url, limit }) => {
    const c = requireClient();
    const { fileKey } = parseFigmaUrl(url);
    const res = await c.getVersions(fileKey);
    const versions = ((res.versions ?? []) as Array<any>).slice(0, limit ?? 30).map((v) => ({
      id: v.id,
      created_at: v.created_at,
      label: v.label || null,
      description: v.description || null,
      user: v.user?.handle ?? v.user?.email ?? null,
    }));
    return {
      content: [
        { type: "text", text: JSON.stringify({ fileKey, count: versions.length, versions }, null, 2) },
      ],
    };
  },
);

// --- figma_diff (Phase 1c — what did the designer change since a baseline?) ---
server.tool(
  "figma_diff",
  "Compare the current state of a Figma page against an earlier version and return exactly what changed: frames added/removed/modified (with changed-node counts) and per-node changes (text, fills incl. gradient/image swaps, tokens, geometry, component/variant, visibility, structure, typography, strokes, effects, corner radius, layer opacity). Entries flagged `hidden` (invisible layers) or `loose` (working notes) are NOT review scope and don't mark their frame modified — never stage annotations on them. Canvas housekeeping is ignored: moving a frame into/between sections and resizing a section are not changes. Use this to scope a review to only what the designer changed — read/screenshot only the changed frames, and anchor annotations only to non-hidden, non-loose node ids in `added`/`modified`. Pass baselineVersionId (from figma_list_versions) or `since` (ISO date — resolves to the newest version at or before that moment, e.g. when the Jira ticket moved to In Progress). Geometry is compared frame-relative, so moving a whole frame around the canvas is not reported as a change.",
  {
    url: z.string().describe("Figma file/page/frame URL (the page to diff)"),
    baselineVersionId: z
      .string()
      .optional()
      .describe("Version id to diff against (from figma_list_versions)"),
    since: z
      .string()
      .optional()
      .describe("ISO date/time — baseline becomes the newest version created at or before this moment. Ignored if baselineVersionId is given."),
    maxChanges: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Cap per changed-node list (added/removed/modified); overflow counted in summary.truncated (default 300)"),
  },
  async ({ url, baselineVersionId, since, maxChanges }) => {
    const c = requireClient();
    const { fileKey, nodeId } = parseFigmaUrl(url);

    // Resolve the baseline version.
    let baseline: { id: string; label: string | null; created_at: string | null } | null = null;
    if (baselineVersionId) {
      baseline = { id: baselineVersionId, label: null, created_at: null };
    } else if (since) {
      const cutoff = new Date(since).getTime();
      if (!Number.isFinite(cutoff)) throw new Error(`'since' is not a valid date: ${since}`);
      const res = await c.getVersions(fileKey);
      const match = ((res.versions ?? []) as Array<any>).find(
        (v) => new Date(v.created_at).getTime() <= cutoff,
      );
      if (!match) {
        throw new Error(
          `No version exists at or before ${since} — the file's history may not reach that far back. Call figma_list_versions to see what's available.`,
        );
      }
      baseline = { id: match.id, label: match.label || null, created_at: match.created_at };
    } else {
      throw new Error(
        "Provide baselineVersionId or since. Call figma_list_versions first to pick the baseline (e.g. the named hand-off version, or the last version before the designer's changes).",
      );
    }

    // Fetch both versions and diff the same page.
    const [baseFile, curFile] = await Promise.all([
      c.getFile(fileKey, undefined, baseline.id),
      c.getFile(fileKey),
    ]);
    const pickCanvas = (file: any, label: string): FigmaNode => {
      const canvases: FigmaNode[] = file.document?.children ?? [];
      const canvas =
        (nodeId ? findCanvasContaining(canvases, nodeId) : null) ?? canvases[0] ?? null;
      if (!canvas) throw new Error(`No pages found in ${label} file ${fileKey}.`);
      return canvas;
    };
    const curCanvas = pickCanvas(curFile, "current");
    // The page may not exist at the baseline (new page) — then everything is "added".
    const baseCanvases: FigmaNode[] = baseFile.document?.children ?? [];
    const baseCanvas =
      baseCanvases.find((p) => p.id === curCanvas.id) ??
      ({ id: curCanvas.id, name: curCanvas.name, type: "CANVAS", children: [] } as FigmaNode);

    const diff = diffPages(snapshotPage(baseCanvas), snapshotPage(curCanvas), maxChanges);
    const payload = {
      fileKey,
      page: { id: curCanvas.id, name: curCanvas.name },
      baseline,
      ...diff,
    };
    return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
  },
);

/** Variable definitions barely change within a review session, but every
 * figma_read_page used to re-fetch local+published variables (2 REST calls) —
 * across a 10-frame review that's ~20 wasted round trips. Cache per fileKey
 * with a short TTL; cache the in-flight promise so concurrent frame reads
 * (parallel batch agents) share one fetch instead of racing. */
const VARIABLES_TTL_MS = 5 * 60_000;
const variablesCache = new Map<
  string,
  { at: number; value: Promise<{ variables: ResolveContext["variables"]; variablesResolved: boolean }> }
>();

function getVariablesCached(
  c: FigmaClient,
  fileKey: string,
): Promise<{ variables: ResolveContext["variables"]; variablesResolved: boolean }> {
  const hit = variablesCache.get(fileKey);
  if (hit && Date.now() - hit.at < VARIABLES_TTL_MS) return hit.value;
  const value = (async () => {
    const variables: ResolveContext["variables"] = {};
    let variablesResolved = false;
    const mergeVarDefs = (defs: Record<string, { name: string; resolvedType?: string }>) => {
      for (const [id, def] of Object.entries(defs)) {
        variables[id] = { name: def.name, resolvedType: def.resolvedType };
      }
    };
    // Local + published fetched in parallel; each degrades gracefully
    // (no Enterprise / not published) — token names just won't resolve.
    const [local, published] = await Promise.allSettled([
      c.getLocalVariables(fileKey),
      c.getPublishedVariables(fileKey),
    ]);
    if (local.status === "fulfilled") {
      mergeVarDefs((local.value.meta?.variables ?? {}) as Record<string, { name: string; resolvedType?: string }>);
      variablesResolved = true;
    }
    if (published.status === "fulfilled") {
      mergeVarDefs((published.value.meta?.variables ?? {}) as Record<string, { name: string; resolvedType?: string }>);
      variablesResolved = variablesResolved || Object.keys(variables).length > 0;
    }
    return { variables, variablesResolved };
  })();
  variablesCache.set(fileKey, { at: Date.now(), value });
  // A failed fetch must not be cached for the TTL — evict so the next read retries.
  value.catch(() => variablesCache.delete(fileKey));
  return value;
}

// --- figma_read_page (Phase 1) ---
server.tool(
  "figma_read_page",
  "Read a Figma page (or a single frame) and return the shared design-evidence payload: simplified nodes plus a `prototype` graph. Every node includes id, position, text, token/style bindings, and component labels. Repeated styling is hoisted into `globalVars` (fills, tokens, strokes, effects, fonts) and referenced from nodes via `fillsRef`/`tokensRef`/`strokesRef`/`effectsRef`/`fontRef` (look up the key to get the values) — this dedup keeps multi-frame reads small. Nodes also carry `cornerRadius` and auto-layout `layout` {mode, gap, padding} inline, so radius/spacing/stroke/shadow inconsistencies are visible for the style sweep. Nodes with Design Mode annotations carry `annotations` (the designer's stated intent — placeholder text, behavior notes, constraints; ALWAYS read a node's and its ancestors' annotations before flagging it, they often answer the question). Not-critique-surface signals: nodes inside component instances carry `inInstance: true` — EXCEPT that a node the designer overrode carries `overridden: true` (+`overriddenFields`) and IS authored critique surface; instances resolve component/library context; nodes outside any frame carry `looseObject: true`; SECTION styling is suppressed. Defaults to the whole page; reads a single frame only when scope:'frame' and the URL has a node-id. For multi-frame designs, prefer figma_list_frames first, then ONE call with `nodeIds` listing every frame you need. Use figma_read_prototype once when you need the complete cross-screen graph without a whole-page node payload.",
  {
    url: z.string().describe("Figma file/page/frame URL"),
    scope: z
      .enum(["page", "frame"])
      .optional()
      .describe("'page' (default) reads the whole page; 'frame' reads only the node in the URL"),
    nodeIds: z
      .array(z.string())
      .min(1)
      .optional()
      .describe(
        "Read SEVERAL frames in one call (one bulk Figma fetch) — e.g. all frames of a review batch. Returns `frames`: one {page, globalVars, nodes, summary} payload per id (missing ids get {id, error}). Overrides scope.",
      ),
    depth: z.number().int().positive().optional().describe("Max tree depth to read"),
    includeHidden: z
      .boolean()
      .optional()
      .describe("Include nodes with visible:false (default false)"),
    collapseVectors: z
      .boolean()
      .optional()
      .describe("Stop descending into vector primitives (icon path noise). Default true."),
    maxNodes: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Cap on emitted nodes; overflow is reported in summary.truncated (default 4000)"),
  },
  async ({ url, scope, nodeIds, depth, includeHidden, collapseVectors, maxNodes }) => {
    const c = requireClient();
    const { fileKey, nodeId } = parseFigmaUrl(url);
    const simplifyOpts = { includeHidden: Boolean(includeHidden), collapseVectors, maxNodes };

    // Bulk path: several frames, ONE nodes fetch, shared (cached) variables.
    if (nodeIds?.length) {
      const normalizedNodeIds = nodeIds.map(normalizeFigmaNodeId);
      const [r, vars] = await Promise.all([
        c.getNodes(fileKey, normalizedNodeIds, depth),
        getVariablesCached(c, fileKey),
      ]);
      const frames = [];
      for (const id of normalizedNodeIds) {
        const entry = r.nodes?.[id];
        if (!entry?.document) {
          frames.push({ id, error: `Node ${id} not found in file ${fileKey}.` });
          continue;
        }
        const doc = entry.document as FigmaNode;
        const ctx: ResolveContext = {
          styles: entry.styles ?? {},
          variables: vars.variables,
          components: entry.components ?? {},
        };
        const { nodes, globalVars, summary } = simplifyPage(doc, simplifyOpts, ctx);
        summary.variablesResolved = vars.variablesResolved;
        summary.excludedComponents = await annotateComponentLibraries(c, nodes, ctx.components);
        frames.push({
          page: { id: doc.id, name: doc.name },
          globalVars,
          nodes,
          summary,
          prototype: buildPrototypeGraph(doc),
        });
      }
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ fileKey, frames }, null, 2) }],
      };
    }

    let rootDoc: FigmaNode;
    let page: { id: string; name: string };
    let stylesRaw: Record<string, { name: string; styleType?: string }> = {};
    let componentsRaw: ResolveContext["components"] = {};

    if (scope === "frame") {
      if (!nodeId) throw new Error("scope:'frame' requires a node-id in the URL.");
      const r = await c.getNodes(fileKey, [nodeId], depth);
      const entry = r.nodes?.[nodeId];
      if (!entry?.document) throw new Error(`Node ${nodeId} not found in file ${fileKey}.`);
      rootDoc = entry.document as FigmaNode;
      page = { id: rootDoc.id, name: rootDoc.name };
      stylesRaw = entry.styles ?? {};
      componentsRaw = entry.components ?? {};
    } else {
      const file = await c.getFile(fileKey, depth);
      const canvases: FigmaNode[] = file.document?.children ?? [];
      let canvas = nodeId ? findCanvasContaining(canvases, nodeId) : null;
      if (!canvas) canvas = canvases[0] ?? null;
      if (!canvas) throw new Error(`No pages found in file ${fileKey}.`);
      rootDoc = canvas;
      page = { id: canvas.id, name: canvas.name };
      stylesRaw = file.styles ?? {};
      componentsRaw = file.components ?? {};
    }

    // Resolve variables (Enterprise; merged local + published, per-file cached).
    // Tokens from *other* subscribed libraries still won't resolve (their defs
    // live in another file) — those degrade to a placeholder.
    const { variables, variablesResolved } = await getVariablesCached(c, fileKey);

    const ctx: ResolveContext = { styles: stylesRaw, variables, components: componentsRaw };
    const { nodes, globalVars, summary } = simplifyPage(rootDoc, simplifyOpts, ctx);
    summary.variablesResolved = variablesResolved;
    summary.excludedComponents = await annotateComponentLibraries(c, nodes, ctx.components);
    const payload = {
      fileKey,
      page,
      globalVars,
      nodes,
      summary,
      prototype: buildPrototypeGraph(rootDoc),
    };
    return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
  },
);

// --- figma_screenshot (renders the design so the model can see it) ---
server.tool(
  "figma_screenshot",
  "Render a Figma page or frame(s) to PNG so the design can be seen visually. Defaults to the frames of the page — sections are expanded into their child frames so each screen renders separately (a URL whose node-id is a section renders that section's frames). Pass nodeIds (e.g. the frames from figma_list_frames) to target specific nodes, or scope:'frame' to render exactly the URL's node as one image.",
  {
    url: z.string().describe("Figma file/page/frame/section URL"),
    nodeIds: z.array(z.string()).optional().describe("Specific node ids to render (overrides scope)"),
    scope: z.enum(["page", "frame"]).optional().describe("'page' (default) renders the page's frames (sections expanded); 'frame' renders exactly the node in the URL, even a whole section, as one image"),
    scale: z.number().positive().max(MAX_SCREENSHOT_SCALE).optional().describe("Render scale (default 2, maximum 4)"),
    format: z.enum(["png", "svg"]).optional().describe("Image format (default png)"),
    maxImages: z.number().int().positive().max(MAX_SCREENSHOT_IMAGES).optional().describe("Cap on number of images (default 10, maximum 40)"),
  },
  async ({ url, nodeIds, scope, scale, format, maxImages }) => {
    const c = requireClient();
    const { fileKey, nodeId } = parseFigmaUrl(url);

    // A section is a grouping, not a screen — rendering it yields one giant
    // unreadable image. Expand a section into its renderable child frames,
    // recursing through NESTED sections (falling back to the section itself
    // when empty/unloaded).
    const expandSection = (section: FigmaNode): string[] => {
      const out: string[] = [];
      for (const n of section.children ?? []) {
        if (n.type === "SECTION") out.push(...expandSection(n));
        else if (RENDERABLE_FRAME_TYPES.has(n.type)) out.push(n.id);
      }
      return out.length ? out : [section.id];
    };

    let ids: string[] = [];
    if (nodeIds?.length) {
      ids = nodeIds.map(normalizeFigmaNodeId);
    } else if (scope === "frame") {
      if (!nodeId) throw new Error("scope:'frame' requires a node-id in the URL.");
      ids = [nodeId]; // literal: exactly this node, even a whole section
    } else if (nodeId && scope !== "page") {
      const r = await c.getNodes(fileKey, [nodeId], 1);
      const doc = r.nodes?.[nodeId]?.document as FigmaNode | undefined;
      ids = doc?.type === "SECTION" ? expandSection(doc) : [nodeId];
    } else {
      // Whole page: collect the page's renderable frames, expanding sections.
      const file = await c.getFile(fileKey, 2);
      const canvases: FigmaNode[] = file.document?.children ?? [];
      const canvas = (nodeId ? findCanvasContaining(canvases, nodeId) : null) ?? canvases[0] ?? null;
      if (!canvas) throw new Error(`No pages found in file ${fileKey}.`);
      await hydrateSections(c, fileKey, canvas, 1);
      ids = (canvas.children ?? [])
        .filter((n) => RENDERABLE_FRAME_TYPES.has(n.type))
        .flatMap((n) => (n.type === "SECTION" ? expandSection(n) : [n.id]));
    }

    const cap = maxImages ?? DEFAULT_SCREENSHOT_IMAGES;
    if (ids.length > cap) ids = ids.slice(0, cap);
    if (ids.length === 0) throw new Error("No renderable nodes found to screenshot.");

    const fmt = format ?? "png";
    const res = await c.getImages(fileKey, ids, { format: fmt, scale });
    if (res.err) throw new Error(`Figma images error: ${res.err}`);
    const images: Record<string, string | null> = res.images ?? {};

    const mimeType = fmt === "svg" ? "image/svg+xml" : "image/png";
    const fetched = await downloadRenderImages(ids, images);

    const content: Array<
      | { type: "text"; text: string }
      | { type: "image"; data: string; mimeType: string }
    > = [];
    const rendered: string[] = [];
    const failed: string[] = [];

    for (const { id, data } of fetched) {
      if (!data) {
        failed.push(id);
        continue;
      }
      content.push({ type: "image", data, mimeType });
      rendered.push(id);
    }

    content.unshift({
      type: "text",
      text: JSON.stringify({ fileKey, rendered, failed, failures: fetched.filter(item => item.error).map(({ id, error }) => ({ id, error })) }, null, 2),
    });
    return { content };
  },
);

// --- figma_stage_annotations (review output, intentionally non-mutating) ---
server.tool(
  "figma_stage_annotations",
  "Stage final review findings for local Plugin API posting in Figma Design Mode. This tool never changes the Figma file. Call it exactly once after the final evidence/screenshot pass, with every surviving finding. It validates the file key, normalizes stable finding IDs, enforces bounded messages and supported review categories, and verifies that each current anchor node exists and can hold an annotation.",
  {
    fileKey: z.string().describe("Figma file key from a current evidence read"),
    annotations: z.array(z.object({
      finding_id: z.string().trim().min(3).max(128).describe("A stable draft finding identifier; the staged result normalizes it deterministically"),
      node_id: z.string().trim().min(1).describe("A current Figma node id to anchor"),
      message: z.string().trim().min(1).max(600).describe("Concise, plain finding text shown in Figma. Put priority only in severity; do not add severity, category, or CritCheck prefixes"),
      issue_key: z.string().regex(/^[a-z][a-z0-9._-]{2,79}$/)
        .describe("Stable lowercase semantic issue slug for this layer and check, independent of finding wording or suggested fix. Reuse it on later runs for the same issue; use another key for a different issue on the same layer."),
      severity: z.enum(["blocker", "high", "medium", "nitpick"]),
      category: z.enum(REVIEW_CATEGORIES),
      source_checks: z.array(z.enum(["copy_check", "flow_hierarchy_check", "simplify", "state_check", "custom_check"])).min(1)
        .optional()
        .describe("Internal attribution used to cross-check the supported review category; never copied to the annotation label"),
    })).min(1).max(100),
  },
  async ({ fileKey, annotations }) => {
    const normalized = annotations.map(({ source_checks, ...annotation }) => ({
      ...annotation,
      // Category is explicit in the output schema. When a reviewer includes
      // source checks, ensure it uses the supported mapping rather than an
      // invented label that the Plugin API cannot match to a file category.
      category: source_checks?.length ? annotationCategoryFromChecks(source_checks) : annotation.category,
    }));
    const pendingAnnotations = await stageAnnotations(requireClient(), fileKey, normalized);
    return {
      content: [{
        type: "text" as const,
        text: JSON.stringify({ fileKey, pendingAnnotations }, null, 2),
      }],
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[critcheck] running on stdio");
