import { findCanvasContaining } from "./simplify.js";
import type { FigmaNode } from "./types.js";

export interface PrototypeReader {
  getFile(fileKey: string, depth?: number): Promise<any>;
  getNodes(fileKey: string, nodeIds: string[], depth?: number): Promise<any>;
}

export interface PrototypeCanvasRead {
  canvas: FigmaNode;
  pagesConsidered: number;
  requestedNodeFound: boolean;
  strategy: "chunked-page-root";
}

/**
 * Resolve and load the page used by the prototype graph without requesting
 * the whole file document in one response. `getNodes` owns the recursive
 * oversized-request recovery: a large page is split into direct-child areas,
 * and those areas are split again as needed.
 */
export async function readPrototypeCanvas(
  client: PrototypeReader,
  fileKey: string,
  requestedNodeId?: string | null,
): Promise<PrototypeCanvasRead> {
  // Depth 1 is only page metadata plus each page's direct children. It is
  // intentionally not used as the graph source; the complete page comes from
  // getNodes below, where oversized payloads can be split safely.
  const file = await client.getFile(fileKey, 1);
  const rawPages: unknown[] = Array.isArray(file.document?.children)
    ? file.document.children
    : [];
  const pages: Array<{ id: string; name: string; type: string }> = rawPages
    .filter((node): node is FigmaNode => Boolean(
      node && typeof node === "object" && typeof (node as FigmaNode).id === "string",
    ))
    .map((node) => ({ id: node.id, name: node.name, type: node.type }));
  if (!pages.length) throw new Error(`No pages found in file ${fileKey}.`);

  const loadPage = async (page: { id: string; name: string }): Promise<FigmaNode> => {
    const response = await client.getNodes(fileKey, [page.id]);
    const document = response.nodes?.[page.id]?.document;
    if (!document) throw new Error(`Page ${page.id} could not be read from file ${fileKey}.`);
    return document as FigmaNode;
  };

  if (!requestedNodeId) {
    return {
      canvas: await loadPage(pages[0]),
      pagesConsidered: 1,
      requestedNodeFound: true,
      strategy: "chunked-page-root",
    };
  }

  // Resolve the common case (a URL pointing at a top-level frame/section)
  // without fully loading every page. This request is also chunk-aware.
  const shallow = await client.getNodes(fileKey, pages.map(({ id }) => id), 1);
  const shallowPages = pages
    .map((page) => shallow.nodes?.[page.id]?.document as FigmaNode | undefined)
    .filter((page): page is FigmaNode => Boolean(page));
  const directPage = shallowPages.find((page) => Boolean(findCanvasContaining([page], requestedNodeId)));
  if (directPage) {
    const page = pages.find(({ id }) => id === directPage.id) ?? directPage;
    return {
      canvas: await loadPage(page),
      pagesConsidered: 1,
      requestedNodeFound: true,
      strategy: "chunked-page-root",
    };
  }

  // A deeply nested URL node is uncommon, but do not silently lose its page:
  // fully load pages one at a time, stopping as soon as the target is found.
  // The first loaded page is retained to preserve the prior first-page
  // fallback for a stale or invalid node id.
  let firstPage: FigmaNode | null = null;
  for (let index = 0; index < pages.length; index++) {
    const page = await loadPage(pages[index]);
    firstPage ??= page;
    if (findCanvasContaining([page], requestedNodeId)) {
      return {
        canvas: page,
        pagesConsidered: index + 1,
        requestedNodeFound: true,
        strategy: "chunked-page-root",
      };
    }
  }

  return {
    canvas: firstPage!,
    pagesConsidered: pages.length,
    requestedNodeFound: false,
    strategy: "chunked-page-root",
  };
}
