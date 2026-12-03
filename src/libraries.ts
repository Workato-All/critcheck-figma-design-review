import { isExcludedLibrary } from "./config.js";
import type { FigmaClient } from "./figma.js";
import type { ResolveContext, SimplifiedNode } from "./types.js";

// Component-library resolution: which library file does a remote component come
// from? Two REST hops per unique component key (component → file_key → file
// name), cached for the server's lifetime so repeat reads are free. Used to
// mark components from excluded libraries (spec/flow utilities a team lists in
// EXCLUDED_LIBRARIES) as not-critique-surface.
const componentLibraryByKey = new Map<string, string | null>(); // component key → library name (null = unresolvable)
const fileNameByKey = new Map<string, string | null>(); // file key → file name
const MAX_LIBRARY_LOOKUPS_PER_READ = 40;

/** Annotate emitted INSTANCE nodes with `component.library` and
 * `component.excluded`; returns how many instances were marked excluded. */
export async function annotateComponentLibraries(
  c: FigmaClient,
  nodes: SimplifiedNode[],
  components: ResolveContext["components"],
): Promise<number> {
  // Unique remote component keys actually used by emitted instances.
  const keyByComponentId = new Map<string, string>();
  for (const n of nodes) {
    const id = n.component?.id;
    if (!id) continue;
    const def = components[id];
    if (def?.remote && def.key) keyByComponentId.set(id, def.key);
  }
  const fresh = [...new Set(keyByComponentId.values())].filter((k) => !componentLibraryByKey.has(k));
  await Promise.all(
    fresh.slice(0, MAX_LIBRARY_LOOKUPS_PER_READ).map(async (key) => {
      try {
        const meta = (await c.getComponent(key))?.meta;
        const fileKey: string | undefined = meta?.file_key;
        if (!fileKey) {
          componentLibraryByKey.set(key, null);
          return;
        }
        if (!fileNameByKey.has(fileKey)) {
          try {
            const fm = await c.getFileMeta(fileKey);
            fileNameByKey.set(fileKey, fm?.file?.name ?? null);
          } catch {
            fileNameByKey.set(fileKey, null); // no access to the library file — fine
          }
        }
        componentLibraryByKey.set(key, fileNameByKey.get(fileKey) ?? null);
      } catch {
        componentLibraryByKey.set(key, null); // unpublished / no access — leave unresolved
      }
    }),
  );
  let excluded = 0;
  for (const n of nodes) {
    const id = n.component?.id;
    if (!id) continue;
    const key = keyByComponentId.get(id);
    const lib = key ? componentLibraryByKey.get(key) : undefined;
    if (!lib) continue;
    n.component!.library = lib;
    if (isExcludedLibrary(lib)) {
      n.component!.excluded = true;
      excluded++;
    }
  }
  return excluded;
}
