import { CosmosDependency } from '../types';

/** Cached parse result for one file, keyed by its stat data. */
interface CacheEntry {
  mtimeMs: number;
  size: number;
  deps: CosmosDependency[];
}

/**
 * In-memory per-file dependency cache. Reuses parse results for unchanged
 * files so a single-file edit only re-parses that file. Invalidates entirely
 * when the file set or parser settings change, since cached target IDs and
 * alias resolution depend on both.
 */
export class DependencyParseCache {
  private entries = new Map<string, CacheEntry>();
  private fileSignature = '';
  private settingsKey = '';

  /** Resets the cache when the file list or settings changed. */
  prepare(filePaths: string[], settingsKey: string): void {
    const signature = [...filePaths].sort().join('\n');
    if (signature !== this.fileSignature || settingsKey !== this.settingsKey) {
      this.entries.clear();
      this.fileSignature = signature;
      this.settingsKey = settingsKey;
    }
  }

  /** Returns cached dependencies when the file's stat data is unchanged. */
  get(filePath: string, mtimeMs: number, size: number): CosmosDependency[] | undefined {
    const entry = this.entries.get(filePath);
    if (!entry || entry.mtimeMs !== mtimeMs || entry.size !== size) {
      return undefined;
    }
    return entry.deps;
  }

  /** Stores dependencies for a file. */
  set(filePath: string, mtimeMs: number, size: number, deps: CosmosDependency[]): void {
    this.entries.set(filePath, { mtimeMs, size, deps });
  }
}

/** Shared cache used across workspace rebuilds in the extension host. */
export const dependencyParseCache = new DependencyParseCache();
