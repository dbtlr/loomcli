export function resolveBuildCacheDir(
  env?: Readonly<Record<string, string | undefined>>,
  cliArgs?: ReadonlySet<string>,
): string | undefined;

export function hashOutputsContent(baseDir: string, outDirs: readonly string[]): string | undefined;

export function storeTargetInCache(
  cacheDir: string | undefined,
  baseDir: string,
  targetName: string,
  key: string,
  outDirs: readonly string[],
  contentHash: string | undefined,
  options?: { readonly maxEntries?: number },
): boolean;

export function restoreTargetFromCache(
  cacheDir: string | undefined,
  baseDir: string,
  targetName: string,
  key: string,
  outDirs: readonly string[],
): string | undefined;
