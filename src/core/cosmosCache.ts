// src/core/cosmosCache.ts
//
// Manages the per-workspace .cosmos.cache file — the expensive-to-compute
// data layer (dependency graph, git churn scores, spatial layout).
//
// THE PROBLEM THIS SOLVES:
//   Every open/refresh/visibility-change previously ran buildFileTree() from
//   scratch: full directory traversal, AST parsing of every source file, AND
//   up to 500 git log entries each with a diffBetween() call. For a project
//   with real git history, the git log step alone can take seconds — and it
//   ran again every time the sidebar regained focus, even with zero changes.
//
// THE FIX:
//   Cache the full CosmosData (files, folders, dependencies, starTree, gitData)
//   alongside a lightweight "fingerprint" of the workspace: a file manifest
//   (relativePath -> {size, mtimeMs}) and the current git HEAD commit hash.
//
//   On every load, we recompute ONLY the fingerprint — a fast directory walk
//   with stat() calls, no AST parsing, no git log. If the fingerprint matches
//   the cached one, we return the cached CosmosData directly: AST parsing and
//   git log are skipped entirely. If it doesn't match (files changed, git HEAD
//   moved), we fall through to a full buildFileTree() and write a fresh cache.
//
// INCREMENTAL PARSE (schema v2):
//   When only some files changed, unchanged files reuse their direct dependency
//   results from `directDependencies` (keyed by file ID) instead of being read
//   and parsed again. Reuse is only applied when the file set is identical to
//   the cached one, because adding/removing a file can change how existing
//   imports resolve.

import * as vscode from 'vscode';
import * as path from 'path';
import { promises as fsPromises } from 'fs';
import pLimit from 'p-limit';
import { CosmosData, CosmosDependency, DependencyLayer } from '../types';
import { buildExclusionList, shouldExclude } from './exclusionManager';
import { findGitRepository } from './gitReader';
import { logger } from '../utils/logger';

const CACHE_SCHEMA_VERSION = 2;
const CACHE_FILENAME = '.cosmos.cache';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Metadata for a single file in the manifest.
 */
export interface FileManifestEntry {
  /** Size in bytes */
  size: number;
  /** Last modified timestamp in milliseconds */
  mtimeMs: number;
}

/**
 * A map of relative file paths to their manifest entries.
 */
export type FileManifest = Record<string, FileManifestEntry>;

/**
 * Complete structure of the .cosmos.cache file.
 */
export interface CosmosCacheData {
  version: number;
  projectId: string;
  /** ISO timestamp of the last full parsing operation */
  lastFullParse: string;
  /** Git HEAD commit hash at the time of caching */
  lastKnownGitHead: string | null;
  /** Manifest of all files included in the cache */
  fileManifest: FileManifest;
  /** Direct dependencies grouped by source file ID (schema v2) */
  directDependencies: Record<string, CosmosDependency[]>;
  /** JSON signature of resolution settings (aliases, baseUrl, goModule) at parse time */
  settingsSignature: string;
  /** The cached cosmos data payload */
  data: CosmosData;
}

/**
 * Represents a workspace fingerprint for cache validation.
 */
export interface FingerprintResult {
  /** Current manifest of files in the workspace */
  manifest: FileManifest;
  /** Current git HEAD commit hash */
  gitHead: string | null;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Read the .cosmos.cache file. Returns null if missing, corrupt, or version
 * mismatched — any of these mean "treat as cache miss, do a full rebuild".
 * Never throws.
 *
 * @param workspaceFolder - The VS Code workspace folder to read from.
 * @param projectId - The project ID to validate against.
 * @returns A promise resolving to CosmosCacheData or null.
 */
export async function readCosmosCache(
  workspaceFolder: vscode.WorkspaceFolder,
  projectId: string
): Promise<CosmosCacheData | null> {
  const filePath = cacheFilePath(workspaceFolder);
  try {
    const raw = await vscode.workspace.fs.readFile(vscode.Uri.file(filePath));
    const parsed = JSON.parse(Buffer.from(raw).toString('utf8')) as Partial<CosmosCacheData>;

    if (parsed.version !== CACHE_SCHEMA_VERSION) {
      logger.log(`.cosmos.cache version mismatch — treating as cache miss`);
      return null;
    }
    if (parsed.projectId !== projectId) {
      logger.log(`.cosmos.cache projectId mismatch — treating as cache miss`);
      return null;
    }
    if (!parsed.data || !parsed.fileManifest) {
      logger.log(`.cosmos.cache missing data/manifest — treating as cache miss`);
      return null;
    }

    return parsed as CosmosCacheData;
  } catch {
    // Missing or corrupt — silent cache miss
    return null;
  }
}

/**
 * Write the .cosmos.cache file. Silent on failure — caching is an optimisation,
 * never a requirement for correctness.
 *
 * @param workspaceFolder - The VS Code workspace folder to write to.
 * @param projectId - The project ID to save.
 * @param data - The complete CosmosData to cache.
 * @param fingerprint - The current fingerprint associated with this data.
 * @returns A promise that resolves when the cache is written.
 */
export async function writeCosmosCache(
  workspaceFolder: vscode.WorkspaceFolder,
  projectId: string,
  data: CosmosData,
  fingerprint: FingerprintResult,
  settingsSignature = ''
): Promise<void> {
  const filePath = cacheFilePath(workspaceFolder);
  const directDependencies: Record<string, CosmosDependency[]> = {};
  for (const fileId of Object.keys(data.files)) {
    directDependencies[fileId] = [];
  }
  for (const dep of data.dependencies) {
    if (dep.layer === DependencyLayer.DIRECT) {
      (directDependencies[dep.sourceId] ??= []).push(dep);
    }
  }

  const cache: CosmosCacheData = {
    version: CACHE_SCHEMA_VERSION,
    projectId,
    lastFullParse: new Date().toISOString(),
    lastKnownGitHead: fingerprint.gitHead,
    fileManifest: fingerprint.manifest,
    directDependencies,
    settingsSignature,
    data,
  };

  try {
    await vscode.workspace.fs.writeFile(
      vscode.Uri.file(filePath),
      Buffer.from(JSON.stringify(cache), 'utf8') // no pretty-print — this file can get large
    );
    logger.log(`.cosmos.cache written (${Object.keys(fingerprint.manifest).length} files)`);
  } catch (err) {
    logger.error(`.cosmos.cache write failed: ${err}`);
  }
}

/**
 * Compute the current "fingerprint" of the workspace.
 *
 * Includes a file manifest (size + mtime per file) and the current git HEAD commit hash.
 * This is used to decide whether the cache is still valid.
 *
 * @param workspaceFolder - The VS Code workspace folder.
 * @returns A promise resolving to the current FingerprintResult.
 */
export async function computeFingerprint(
  workspaceFolder: vscode.WorkspaceFolder
): Promise<FingerprintResult> {
  const [manifest, gitHead] = await Promise.all([
    buildLightManifest(workspaceFolder),
    getCurrentGitHead(workspaceFolder.uri.fsPath),
  ]);
  return { manifest, gitHead };
}

/**
 * Compare two fingerprints for equality.
 *
 * @param a - The first fingerprint.
 * @param b - The second fingerprint.
 * @returns True if they match exactly.
 */
export function fingerprintsMatch(a: FingerprintResult, b: FingerprintResult): boolean {
  if (a.gitHead !== b.gitHead) {
    return false;
  }
  const aKeys = Object.keys(a.manifest);
  const bKeys = Object.keys(b.manifest);
  if (aKeys.length !== bKeys.length) {
    return false;
  }
  for (const key of aKeys) {
    const ea = a.manifest[key];
    const eb = b.manifest[key];
    if (!eb || ea.size !== eb.size || ea.mtimeMs !== eb.mtimeMs) {
      return false;
    }
  }
  return true;
}

/**
 * Selects persisted per-file direct dependencies that can safely be reused:
 * - the file set must be identical to the cached one (adding/removing files
 *   can change how existing imports resolve),
 * - resolution settings must be unchanged,
 * - the file's size and mtime must match the cached manifest entry.
 */
export function selectReusableFileDeps(
  cache: CosmosCacheData,
  current: FingerprintResult,
  settingsSignature: string
): Record<string, CosmosDependency[]> | undefined {
  if (!cache.directDependencies || cache.settingsSignature !== settingsSignature) {
    return undefined;
  }
  const cachedIds = Object.keys(cache.directDependencies);
  const currentIds = Object.keys(current.manifest);
  if (cachedIds.length !== currentIds.length) {
    return undefined;
  }
  const currentSet = new Set(currentIds);
  for (const id of cachedIds) {
    if (!currentSet.has(id) || !current.manifest[id]) {
      return undefined;
    }
  }
  const reusable: Record<string, CosmosDependency[]> = {};
  for (const id of cachedIds) {
    const cachedEntry = cache.fileManifest[id];
    const currentEntry = current.manifest[id];
    if (
      cachedEntry &&
      currentEntry &&
      cachedEntry.size === currentEntry.size &&
      cachedEntry.mtimeMs === currentEntry.mtimeMs
    ) {
      reusable[id] = cache.directDependencies[id];
    }
  }
  return reusable;
}

/**
 * Generates a deterministic project ID from a filesystem path.
 *
 * @param fsPath - The absolute filesystem path.
 * @returns A unique string identifier.
 */
export function makeProjectId(fsPath: string): string {
  let hash = 0;
  for (let i = 0; i < fsPath.length; i++) {
    const char = fsPath.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return `cosmos_${Math.abs(hash).toString(16)}`;
}

// ---------------------------------------------------------------------------
// Internal: lightweight directory walk (stat only, no file content reads)
// ---------------------------------------------------------------------------

/**
 * Normalizes a path by replacing backslashes with forward slashes.
 *
 * @param p - The path string.
 * @returns Normalized path.
 */
function normalizePath(p: string): string {
  return p.replace(/\\/g, '/');
}

/**
 * Builds a lightweight manifest of all files in the workspace.
 *
 * @param workspaceFolder - The VS Code workspace folder.
 * @returns A promise resolving to the FileManifest.
 */
async function buildLightManifest(workspaceFolder: vscode.WorkspaceFolder): Promise<FileManifest> {
  const workspaceRoot = workspaceFolder.uri.fsPath;
  const exclusions = await buildExclusionList(workspaceRoot);
  const manifest: FileManifest = {};

  async function walk(dirUri: vscode.Uri, visited: Set<string>): Promise<void> {
    const limit = pLimit(10); // same concurrency as fileTree.ts's traverseDirectory
    // realpath so symlinks to an ancestor are detected as loops (same as fileTree.ts)
    const realPath = await fsPromises
      .realpath(dirUri.fsPath)
      .catch(() => path.resolve(dirUri.fsPath));
    if (visited.has(realPath)) {
      return;
    }
    visited.add(realPath);

    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(dirUri);
    } catch {
      return;
    }

    const tasks = entries.map(([name, fileType]) =>
      limit(async () => {
        const entryUri = vscode.Uri.joinPath(dirUri, name);
        const entryRelative = normalizePath(path.relative(workspaceRoot, entryUri.fsPath));

        if (shouldExclude(entryRelative, exclusions)) {
          return;
        }

        if (fileType === vscode.FileType.Directory) {
          await walk(entryUri, visited);
          return;
        }
        if (fileType !== vscode.FileType.File) {
          return;
        }

        try {
          const stat = await vscode.workspace.fs.stat(entryUri);
          manifest[entryRelative] = { size: stat.size, mtimeMs: stat.mtime };
        } catch {
          // File disappeared between readDirectory and stat — skip
        }
      })
    );

    await Promise.all(tasks);
  }

  await walk(workspaceFolder.uri, new Set());
  return manifest;
}

// ---------------------------------------------------------------------------
// Internal: current git HEAD via VS Code's built-in git extension
//
// Deliberately does NOT call repo.log() — that's the expensive operation
// (up to 500 diffBetween calls in gitReader.ts). repo.state.HEAD.commit is
// already known to the extension from its own state tracking — reading it
// is synchronous and free.
// ---------------------------------------------------------------------------

/**
 * Gets the current git HEAD commit hash using the VS Code Git extension.
 *
 * @param workspaceRootFsPath - The absolute filesystem path to the workspace root.
 * @returns A promise resolving to the commit hash or null.
 */
async function getCurrentGitHead(workspaceRootFsPath: string): Promise<string | null> {
  try {
    const gitExtension = vscode.extensions.getExtension('vscode.git');
    if (!gitExtension) {
      return null;
    }
    const git = gitExtension.exports.getAPI(1);
    if (!git) {
      return null;
    }
    const repo = findGitRepository(git.repositories, workspaceRootFsPath);

    return repo?.state?.HEAD?.commit ?? null;
  } catch {
    return null;
  }
}

/**
 * Gets the absolute path to the .cosmos.cache file for a workspace.
 *
 * @param workspaceFolder - The VS Code workspace folder.
 * @returns The absolute path string.
 */
function cacheFilePath(workspaceFolder: vscode.WorkspaceFolder): string {
  return path.join(workspaceFolder.uri.fsPath, CACHE_FILENAME);
}
