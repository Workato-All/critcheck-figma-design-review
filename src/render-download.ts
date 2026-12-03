export const MAX_SCREENSHOT_IMAGES = 40;
export const DEFAULT_SCREENSHOT_IMAGES = 10;
export const MAX_SCREENSHOT_SCALE = 4;
export const MAX_RENDER_BYTES = 20 * 1024 * 1024;
export const MAX_RENDER_BATCH_BYTES = 64 * 1024 * 1024;
export const RENDER_CONCURRENCY = 4;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

interface DownloadOptions {
  fetchImpl?: typeof fetch;
  maxImageBytes?: number;
  maxTotalBytes?: number;
}

/** Bound both in-flight work and retained image data, including chunked bodies. */
export async function downloadRenderImages(
  ids: string[],
  urls: Record<string, string | null>,
  { fetchImpl = fetch, maxImageBytes = MAX_RENDER_BYTES, maxTotalBytes = MAX_RENDER_BATCH_BYTES }: DownloadOptions = {},
): Promise<Array<{ id: string; data: string | null; error?: string }>> {
  if (ids.length > MAX_SCREENSHOT_IMAGES) throw new Error(`Screenshots accept at most ${MAX_SCREENSHOT_IMAGES} images per call`);
  const results: Array<{ id: string; data: string | null; error?: string }> = new Array(ids.length);
  let next = 0;
  let batchBytes = 0;

  async function download(id: string): Promise<string> {
    if (!urls[id]) throw new Error("Figma returned no image URL");
    let url = new URL(urls[id]!);
    const signal = AbortSignal.timeout(30_000);
    let response!: Response;
    for (let redirects = 0; ; redirects++) {
      if (url.protocol !== "https:") throw new Error("Render downloads require HTTPS");
      response = await fetchImpl(url, { signal, redirect: "manual" });
      if (!REDIRECT_STATUSES.has(response.status)) break;
      await response.body?.cancel();
      if (redirects >= 3) throw new Error("Render download exceeded three redirects");
      const location = response.headers.get("location");
      if (!location) throw new Error("Render redirect has no destination");
      url = new URL(location, url);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Render download failed (${response.status})`);
    }
    const announced = Number(response.headers.get("content-length"));
    if (announced > maxImageBytes || announced > maxTotalBytes - batchBytes) {
      await response.body?.cancel();
      throw new Error("Render exceeds the image or batch byte limit");
    }
    if (!response.body) throw new Error("Render download has no body");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (size + value.byteLength > maxImageBytes || batchBytes + value.byteLength > maxTotalBytes) {
          throw new Error("Render exceeds the image or batch byte limit");
        }
        size += value.byteLength;
        batchBytes += value.byteLength;
        chunks.push(value);
      }
      return Buffer.concat(chunks, size).toString("base64");
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
  }

  async function worker() {
    while (next < ids.length) {
      const index = next++;
      const id = ids[index];
      try { results[index] = { id, data: await download(id) }; }
      catch (error) { results[index] = { id, data: null, error: String((error as Error).message) }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(RENDER_CONCURRENCY, ids.length) }, worker));
  return results;
}
