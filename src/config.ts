/** Parse component libraries that a team has explicitly marked as context —
 * spec/flow utilities used decoratively (flow markers, status badges, connector
 * arrows). Matching is case-insensitive and treats each configured value as a
 * substring of the library file's name, so leading emoji don't matter
 * ("🧰 Flow Kit" matches "Flow Kit"). */
export function parseExcludedLibraries(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Empty by default: adopters choose their own exclusions with the
 * EXCLUDED_LIBRARIES env var (comma-separated). */
export function excludedLibraries(): string[] {
  return parseExcludedLibraries(process.env.EXCLUDED_LIBRARIES);
}

export function isExcludedLibrary(libraryName: string): boolean {
  const n = libraryName.toLowerCase();
  return excludedLibraries().some((x) => n.includes(x.toLowerCase()));
}
