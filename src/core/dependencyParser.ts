// src/core/dependencyParser.ts

import * as path from 'path';
import { promises as fsPromises } from 'fs';
import * as vscode from 'vscode';
import pLimit from 'p-limit';
import { CosmosData, CosmosDependency, DependencyLayer, DependencyType } from '../types';
import { logger } from '../utils/logger';
import { ALL_PARSERS, normalizePath, ParserSettings, ParserContext } from './parsers';
import { ProgressCallback, noopProgress } from './progress';
import { dependencyParseCache, DependencyParseCache } from './parseCache';

/** In-memory cache for cross-root parse results, keyed by combined file set + settings. */
const crossRootParseCache = new DependencyParseCache();

/**
 * A map of path aliases to one or more replacement paths.
 */
export type AliasMap = Record<string, string | string[]>;

/**
 * Strips single-line and multi-line comments from JSON content.
 *
 * @param content - The JSON string content.
 * @returns The JSON content without comments.
 */
function stripJsonComments(content: string): string {
  return content.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Parses JSON content while safely handling comments.
 *
 * @param content - The raw string content.
 * @returns The parsed object, or null if parsing fails.
 */
export function parseJsonConfig(content: string): any | null {
  try {
    return JSON.parse(stripJsonComments(content));
  } catch {
    return null;
  }
}

/**
 * Extracts path aliases from a compilerOptions.paths-style object.
 *
 * @param paths - The paths configuration object.
 * @returns A normalized AliasMap.
 */
export function extractAliasesFromPaths(paths: Record<string, unknown>): AliasMap {
  const aliases: AliasMap = {};

  for (const [alias, targets] of Object.entries(paths)) {
    if (!Array.isArray(targets) || targets.length === 0) {
      continue;
    }
    const normalizedTargets = targets
      .filter((target) => typeof target === 'string')
      .map((target) => normalizePath(String(target)));
    if (normalizedTargets.length === 0) {
      continue;
    }
    aliases[normalizePath(alias)] =
      normalizedTargets.length === 1 ? normalizedTargets[0] : normalizedTargets;
  }

  return aliases;
}

/**
 * Converts a path to be relative to the workspace root.
 *
 * @param basePath - The path to convert.
 * @param workspaceRoot - The absolute path of the workspace root.
 * @returns The workspace-relative normalized path.
 */
function toWorkspaceRelative(basePath: string, workspaceRoot: string): string {
  const absolute = path.isAbsolute(basePath) ? basePath : path.join(workspaceRoot, basePath);
  return normalizePath(path.relative(workspaceRoot, absolute) || '.');
}

/**
 * Resolves an `extends` specifier to candidate absolute config paths.
 *
 * @param fromFile - Absolute path of the config file declaring `extends`.
 * @param spec - The extends specifier (relative path or package name).
 * @param workspaceRoot - Absolute workspace root used for `node_modules` lookups.
 * @returns Candidate paths in lookup order.
 */
export function resolveExtendsPaths(fromFile: string, spec: string, workspaceRoot: string): string[] {
  const base =
    spec.startsWith('.') || path.isAbsolute(spec)
      ? path.resolve(path.dirname(fromFile), spec)
      : path.join(workspaceRoot, 'node_modules', spec);
  const candidates = [base];
  if (!base.endsWith('.json')) {
    candidates.push(`${base}.json`);
    candidates.push(path.join(base, 'tsconfig.json'));
  }
  return candidates;
}

/**
 * Merges a base config with a child config (child compilerOptions win per key).
 */
function mergeConfigs(base: any | null, child: any): any {
  const merged = { ...(base || {}), ...child };
  merged.compilerOptions = {
    ...(base?.compilerOptions || {}),
    ...(child.compilerOptions || {}),
  };
  return merged;
}

/**
 * Reads a config along with its full `extends` chain and returns the merged result.
 *
 * @param configPath - Absolute path of the config to load.
 * @param workspaceRoot - Absolute workspace root.
 * @param readText - Loader returning file text or null when unavailable.
 * @param seen - Cycle guard.
 * @param depth - Recursion guard.
 */
export async function parseConfigWithExtends(
  configPath: string,
  workspaceRoot: string,
  readText: (absolutePath: string) => Promise<string | null>,
  seen: Set<string> = new Set(),
  depth = 0
): Promise<any | null> {
  if (depth > 10) {
    return null;
  }
  const absolute = path.resolve(configPath);
  if (seen.has(absolute)) {
    return null;
  }
  seen.add(absolute);

  const raw = await readText(absolute);
  if (raw === null) {
    return null;
  }
  const parsed = parseJsonConfig(raw);
  if (!parsed) {
    return null;
  }

  // Normalize baseUrl to an absolute path relative to this config's directory
  // so inherited baseUrl values resolve against the config that defined them.
  if (parsed.compilerOptions && typeof parsed.compilerOptions.baseUrl === 'string') {
    parsed.compilerOptions.baseUrl = path.resolve(
      path.dirname(absolute),
      parsed.compilerOptions.baseUrl
    );
  }

  const extendsField = parsed.extends;
  const specs = typeof extendsField === 'string'
    ? [extendsField]
    : Array.isArray(extendsField)
      ? extendsField.filter((value): value is string => typeof value === 'string')
      : [];

  let baseConfig: any | null = null;
  for (const spec of specs) {
    for (const candidate of resolveExtendsPaths(absolute, spec, workspaceRoot)) {
      // Copy `seen` per branch: diamond extends graphs (a extends b and c,
      // both extending base) must load `base` through each branch; only a
      // cycle along the active chain should stop recursion.
      const loaded = await parseConfigWithExtends(
        candidate,
        workspaceRoot,
        readText,
        new Set(seen),
        depth + 1
      );
      if (loaded) {
        baseConfig = mergeConfigs(baseConfig, loaded);
        break;
      }
    }
  }

  return mergeConfigs(baseConfig, parsed);
}

/**
 * Reads settings (aliases, baseUrl) from a TypeScript or JavaScript config file,
 * following `extends` chains.
 *
 * @param workspaceRoot - The absolute path to the workspace root.
 * @param fileName - The config file name to read.
 * @returns A promise resolving to ParserSettings.
 */
async function readConfigSettings(
  workspaceRoot: string,
  fileName: 'tsconfig.json' | 'jsconfig.json'
): Promise<ParserSettings> {
  try {
    const configPath = path.join(workspaceRoot, fileName);
    const parsed = await parseConfigWithExtends(
      configPath,
      workspaceRoot,
      async (absolutePath) => {
        try {
          const raw = await vscode.workspace.fs.readFile(vscode.Uri.file(absolutePath));
          return Buffer.from(raw).toString('utf8');
        } catch {
          return null;
        }
      }
    );

    if (!parsed) {
      return { aliases: {} };
    }

    const compilerOptions = parsed.compilerOptions || {};
    const aliases = extractAliasesFromPaths(compilerOptions.paths || {});
    const baseUrl = compilerOptions.baseUrl
      ? toWorkspaceRelative(String(compilerOptions.baseUrl), workspaceRoot)
      : undefined;

    return { aliases, baseUrl };
  } catch {
    return { aliases: {} };
  }
}

/**
 * Reads module aliases from package.json (e.g., _moduleAliases or imports).
 *
 * @param workspaceRoot - The absolute path to the workspace root.
 * @returns A promise resolving to an AliasMap.
 */
async function readPackageAliases(workspaceRoot: string): Promise<AliasMap> {
  try {
    const packageUri = vscode.Uri.file(path.join(workspaceRoot, 'package.json'));
    const raw = await vscode.workspace.fs.readFile(packageUri);
    const parsed = parseJsonConfig(Buffer.from(raw).toString('utf8'));
    const aliases: AliasMap = {};

    if (!parsed) {
      return aliases;
    }

    const moduleAliases = parsed._moduleAliases;
    if (moduleAliases && typeof moduleAliases === 'object' && !Array.isArray(moduleAliases)) {
      for (const [alias, target] of Object.entries(moduleAliases)) {
        if (typeof target === 'string') {
          aliases[normalizePath(alias)] = normalizePath(target);
        }
      }
    }

    const imports = parsed.imports;
    if (imports && typeof imports === 'object' && !Array.isArray(imports)) {
      for (const [alias, target] of Object.entries(imports)) {
        if (typeof target === 'string' && (target.startsWith('./') || target.startsWith('/'))) {
          aliases[normalizePath(alias)] = normalizePath(target);
        }
      }
    }

    return aliases;
  } catch {
    return {};
  }
}

/**
 * Attempts to extract aliases from common Vite configuration file names.
 *
 * @param workspaceRoot - The absolute path to the workspace root.
 * @returns A promise resolving to an AliasMap.
 */
async function readViteAliases(workspaceRoot: string): Promise<AliasMap> {
  const aliases: AliasMap = {};
  const configNames = ['vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vite.config.cjs'];

  for (const configName of configNames) {
    try {
      const configUri = vscode.Uri.file(path.join(workspaceRoot, configName));
      const raw = await vscode.workspace.fs.readFile(configUri);
      const content = Buffer.from(raw).toString('utf8');
      const aliasRegex =
        /['"]([^'"]+)['"]\s*:\s*path\.resolve\(\s*__dirname\s*,\s*['"]([^'"]+)['"]\s*\)/g;

      let match: RegExpExecArray | null;
      while ((match = aliasRegex.exec(content)) !== null) {
        aliases[normalizePath(match[1])] = normalizePath(match[2]);
      }
    } catch {
      // Config files are optional; keep scanning the other common names.
    }
  }

  return aliases;
}

/**
 * Extracts the module path from go.mod content.
 *
 * @param content - Raw go.mod content.
 * @returns The module path, or undefined when absent.
 */
export function extractGoModule(content: string): string | undefined {
  const match = content.match(/^\s*module\s+(\S+)/m);
  return match?.[1];
}

/**
 * Reads the module path from the workspace's go.mod, if present.
 *
 * @param workspaceRoot - The absolute path to the workspace root.
 * @returns A promise resolving to the module path or undefined.
 */
async function readGoModule(workspaceRoot: string): Promise<string | undefined> {
  try {
    const goModUri = vscode.Uri.file(path.join(workspaceRoot, 'go.mod'));
    const raw = await vscode.workspace.fs.readFile(goModUri);
    return extractGoModule(Buffer.from(raw).toString('utf8'));
  } catch {
    return undefined;
  }
}

/**
 * Loads and merges all resolution settings from workspace configuration files.
 *
 * @param workspaceRoot - The absolute path to the workspace root.
 * @returns A promise resolving to the combined ParserSettings.
 */
export async function loadResolutionSettings(workspaceRoot: string): Promise<ParserSettings> {
  const tsConfig = await readConfigSettings(workspaceRoot, 'tsconfig.json');
  const jsConfig = await readConfigSettings(workspaceRoot, 'jsconfig.json');
  const packageAliases = await readPackageAliases(workspaceRoot);
  const viteAliases = await readViteAliases(workspaceRoot);
  const goModule = await readGoModule(workspaceRoot);

  return {
    aliases: {
      ...packageAliases,
      ...viteAliases,
      ...jsConfig.aliases,
      ...tsConfig.aliases,
    },
    baseUrl: tsConfig.baseUrl ?? jsConfig.baseUrl,
    goModule,
  };
}

/**
 * Reads the content of a file as a string.
 *
 * @param filePath - The absolute path to the file.
 * @returns A promise resolving to the file content string.
 */
async function readFileContent(filePath: string): Promise<string> {
  const raw = await vscode.workspace.fs.readFile(vscode.Uri.file(filePath));
  return Buffer.from(raw).toString('utf8');
}

/**
 * Builds the extension → parser lookup shared by the in-repo and cross-root passes.
 */
function buildExtensionParserMap(): Map<string, (typeof ALL_PARSERS)[0]> {
  const extensionMap = new Map<string, (typeof ALL_PARSERS)[0]>();
  for (const parser of ALL_PARSERS) {
    for (const ext of parser.extensions) {
      extensionMap.set(ext, parser);
    }
  }
  return extensionMap;
}

/**
 * Builds a map of normalized file paths to their original file IDs.
 *
 * @param data - The CosmosData containing the files.
 * @returns A record mapping normalized paths to file IDs.
 */
function buildNormalizedFileMap(data: CosmosData): Record<string, string> {
  const normalizedFileIds: Record<string, string> = {};
  for (const fileId of Object.keys(data.files)) {
    normalizedFileIds[normalizePath(fileId)] = fileId;
  }
  return normalizedFileIds;
}

/**
 * Builds an index of Java package names to file IDs.
 *
 * @param data - The CosmosData containing the files.
 * @returns A map of Java package names to file IDs.
 */
function buildJavaPackageIndex(data: CosmosData): Map<string, string> {
  const index = new Map<string, string>();
  const rootMarkers = ['src/main/java/', 'src/test/java/', 'src/integrationTest/java/', 'src/'];

  for (const file of Object.values(data.files)) {
    if (file.extension.toLowerCase() !== 'java') {
      continue;
    }

    const normalizedId = normalizePath(file.id).replace(/\.java$/, '');
    const candidates = new Set<string>([normalizedId.replace(/\//g, '.')]);

    for (const marker of rootMarkers) {
      const markerIndex = normalizedId.indexOf(marker);
      if (markerIndex >= 0) {
        candidates.add(normalizedId.slice(markerIndex + marker.length).replace(/\//g, '.'));
      }
    }

    for (const candidate of candidates) {
      if (candidate && !index.has(candidate)) {
        index.set(candidate, file.id);
      }
    }
  }

  return index;
}

/**
 * Removes duplicate dependencies from an array.
 *
 * @param deps - Array of dependencies to deduplicate.
 * @returns A new array containing only unique dependencies.
 */
export function dedupeDependencies(deps: CosmosDependency[]): CosmosDependency[] {
  const seen = new Set<string>();
  const unique: CosmosDependency[] = [];

  for (const dep of deps) {
    const key = `${dep.sourceId}|${dep.targetId}|${dep.layer}|${dep.type}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(dep);
  }

  return unique;
}

/**
 * Parses all files in the cosmos to identify direct dependencies.
 *
 * Uses a pool of language-specific parsers to scan file content and resolve imports.
 *
 * @param data - The CosmosData to populate with dependencies.
 * @param workspaceRootOverride - Optional override for the workspace root path.
 * @param onProgress - Optional callback to report parsing progress.
 * @param reusedFileDeps - Persisted per-file direct dependencies safe to reuse.
 * @param settingsOverride - Preloaded resolution settings; loaded from disk when omitted.
 * @returns A promise resolving to an array of identified direct dependencies.
 */
export async function parseDependencies(
  data: CosmosData,
  workspaceRootOverride?: string,
  onProgress: ProgressCallback = noopProgress,
  reusedFileDeps?: Record<string, CosmosDependency[]>,
  settingsOverride?: ParserSettings
): Promise<CosmosDependency[]> {
  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceRootOverride && (!workspaceFolders || workspaceFolders.length === 0)) {
    return [];
  }

  const workspaceRoot = workspaceRootOverride ?? workspaceFolders![0].uri.fsPath;
  const settings = settingsOverride ?? (await loadResolutionSettings(workspaceRoot));
  const normalizedFileIds = buildNormalizedFileMap(data);
  const javaPackageIndex = buildJavaPackageIndex(data);
  const allDeps: CosmosDependency[] = [];

  const extensionMap = buildExtensionParserMap();

  const limit = pLimit(10); // Process 10 files at a time
  const totalFiles = Object.keys(data.files).length;
  let completedFiles = 0;
  dependencyParseCache.prepare(
    Object.values(data.files).map((file) => file.path),
    JSON.stringify(settings)
  );

  if (totalFiles === 0) {
    onProgress('parse', 1, 1);
  }

  const tasks = Object.keys(data.files).map((fileId) => {
    return limit(async () => {
      const file = data.files[fileId];
      const extension = file.extension.toLowerCase();
      const parser = extensionMap.get(extension);

      if (!parser) {
        completedFiles++;
        onProgress('parse', completedFiles, totalFiles);
        return [];
      }

      const reused = reusedFileDeps?.[fileId];
      if (reused) {
        // Reuse from the persisted cache: the file set is identical, so resolve
        // results for unchanged files are still valid. Drop any dependency
        // pointing at a file that no longer exists in the data map.
        const valid = reused.filter(
          (dep) => data.files[dep.sourceId] && data.files[dep.targetId]
        );
        completedFiles++;
        onProgress('parse', completedFiles, totalFiles);
        return valid;
      }

      try {
        let stat: { mtimeMs: number; size: number } | null = null;
        try {
          stat = await fsPromises.stat(file.path);
        } catch {
          // File disappeared between walk and parse; readFileContent will report it.
        }
        if (stat) {
          const cached = dependencyParseCache.get(file.path, stat.mtimeMs, stat.size);
          if (cached) {
            completedFiles++;
            onProgress('parse', completedFiles, totalFiles);
            return cached;
          }
        }

        const content = await readFileContent(file.path);
        const context: ParserContext = {
          fileId,
          content,
          settings,
          normalizedFileIds,
          javaPackageIndex,
        };

        const fileDeps = await parser.parse(context);
        if (stat) {
          dependencyParseCache.set(file.path, stat.mtimeMs, stat.size, fileDeps);
        }

        if (fileDeps.length > 0) {
          logger.log(`${fileId}: ${fileDeps.length} dependencies found`);
        }
        completedFiles++;
        onProgress('parse', completedFiles, totalFiles);
        return fileDeps;
      } catch (err) {
        logger.warn(`Could not parse ${fileId}: ${err}`);
        completedFiles++;
        onProgress('parse', completedFiles, totalFiles);
        return [];
      }
    });
  });

  const results = await Promise.all(tasks);
  results.forEach((deps: CosmosDependency[]) => allDeps.push(...deps));

  const deduped = dedupeDependencies(allDeps);
  logger.log(`Total dependencies found: ${deduped.length}`);
  return deduped;
}

/**
 * Resolves imports that cross workspace-folder boundaries (multi-root
 * workspaces). Each file is parsed with its own folder's resolution settings
 * against an index containing every workspace folder's files, so relative
 * imports (`../../shared/src/x`) and aliases pointing outside a folder resolve.
 *
 * Only dependencies whose target lives in a different workspace folder are
 * returned; same-folder dependencies are already computed by `parseDependencies`.
 *
 * @param data - Combined CosmosData with prefixed file IDs (`folder:relative`).
 * @param workspaceRoots - Map of workspace folder name to absolute path.
 * @returns Cross-root direct dependencies.
 */
export async function resolveCrossRootDependencies(
  data: CosmosData,
  workspaceRoots: Record<string, string>
): Promise<CosmosDependency[]> {
  const names = Object.keys(workspaceRoots).sort((a, b) => b.length - a.length);
  if (names.length < 2) {
    return [];
  }

  const settingsByRoot: Record<string, ParserSettings> = {};
  for (const name of names) {
    settingsByRoot[name] = await loadResolutionSettings(workspaceRoots[name]);
  }

  const absoluteFileIds: Record<string, string> = {};
  const rootRelativeIds: Record<string, Record<string, string>> = {};
  const fileRoot = new Map<string, string>();
  for (const name of names) {
    rootRelativeIds[name] = {};
  }

  for (const [fileId, file] of Object.entries(data.files)) {
    const rootName = names.find((name) => fileId.startsWith(`${name}:`));
    if (!rootName) {
      // File IDs are prefixed with a workspace folder name; without a match we
      // cannot pick settings for this file, so skip it rather than guess.
      continue;
    }
    fileRoot.set(fileId, rootName);
    absoluteFileIds[normalizePath(file.path)] = fileId;
    rootRelativeIds[rootName][fileId.slice(rootName.length + 1)] = fileId;
  }

  // Add every peer file under its path relative to each root so aliases that
  // point outside the current workspace folder (e.g. "../shared/src/*") resolve.
  for (const name of names) {
    const rootPath = workspaceRoots[name];
    for (const [fileId, file] of Object.entries(data.files)) {
      const owner = fileRoot.get(fileId);
      if (!owner || owner === name) {
        continue;
      }
      const relative = normalizePath(path.relative(rootPath, file.path));
      if (relative && !rootRelativeIds[name][relative]) {
        rootRelativeIds[name][relative] = fileId;
      }
    }
  }

  const extensionMap = buildExtensionParserMap();

  const javaPackageIndex = buildJavaPackageIndex(data);
  const existing = new Set(
    data.dependencies.map((dep) => `${dep.sourceId}|${dep.targetId}|${dep.layer}|${dep.type}`)
  );
  const crossDeps: CosmosDependency[] = [];
  const limit = pLimit(10);

  // Reuse in-memory parse results across rebuilds in the same extension session.
  // The key covers the file set (inside prepare) plus every root's settings.
  crossRootParseCache.prepare(
    Object.values(data.files).map((file) => file.path),
    `${JSON.stringify(settingsByRoot)}|${names.join(',')}`
  );

  await Promise.all(
    Object.entries(data.files).map(([fileId, file]) =>
      limit(async () => {
        const parser = extensionMap.get(file.extension.toLowerCase());
        const rootName = fileRoot.get(fileId);
        if (!parser || !rootName) {
          return;
        }
        try {
          let stat: { mtimeMs: number; size: number } | null = null;
          try {
            stat = await fsPromises.stat(file.path);
          } catch {
            // File disappeared between walk and parse; readFileContent will report it.
          }
          let parsed: CosmosDependency[] | undefined;
          if (stat) {
            parsed = crossRootParseCache.get(file.path, stat.mtimeMs, stat.size);
          }
          if (!parsed) {
            const content = await readFileContent(file.path);
            const context: ParserContext = {
              fileId: normalizePath(file.path),
              content,
              settings: settingsByRoot[rootName],
              normalizedFileIds: { ...rootRelativeIds[rootName], ...absoluteFileIds },
              javaPackageIndex,
            };
            parsed = await parser.parse(context);
            if (stat) {
              crossRootParseCache.set(file.path, stat.mtimeMs, stat.size, parsed);
            }
          }
          for (const dep of parsed) {
            if (!data.files[dep.targetId]) {
              continue;
            }
            if (fileRoot.get(dep.targetId) === rootName) {
              continue;
            }
            const rebased: CosmosDependency = { ...dep, sourceId: fileId };
            const key = `${rebased.sourceId}|${rebased.targetId}|${rebased.layer}|${rebased.type}`;
            if (!existing.has(key)) {
              existing.add(key);
              crossDeps.push(rebased);
            }
          }
        } catch (err) {
          logger.warn(`Cross-root parse failed for ${fileId}: ${err}`);
        }
      })
    )
  );

  return crossDeps;
}

/**
 * Loads path aliases from all supported configuration files in a workspace.
 *
 * @param workspaceRoot - The absolute path to the workspace root.
 * @returns A promise resolving to an AliasMap.
 */
export async function loadAliases(workspaceRoot: string): Promise<AliasMap> {
  const settings = await loadResolutionSettings(workspaceRoot);
  return settings.aliases;
}

/**
 * Returns a stable signature of the resolution settings for a workspace so
 * persisted parse results can be invalidated when config files change.
 */
export async function getSettingsSignature(workspaceRoot: string): Promise<string> {
  return JSON.stringify(await loadResolutionSettings(workspaceRoot));
}

/**
 * Computes indirect (transitive) dependencies based on direct connections.
 *
 * If A -> B and B -> C, then an indirect dependency A -> C is created.
 *
 * @param directDeps - Array of direct dependencies.
 * @returns Array of identified indirect dependencies.
 */
export function computeIndirectDependencies(directDeps: CosmosDependency[]): CosmosDependency[] {
  const indirectDeps: CosmosDependency[] = [];
  const directMap = new Map<string, Set<string>>();

  for (const dep of directDeps) {
    if (!directMap.has(dep.sourceId)) {
      directMap.set(dep.sourceId, new Set());
    }
    directMap.get(dep.sourceId)!.add(dep.targetId);
  }

  for (const [sourceId, directTargets] of directMap.entries()) {
    for (const middleId of directTargets) {
      const middleTargets = directMap.get(middleId);
      if (!middleTargets) {
        continue;
      }

      for (const targetId of middleTargets) {
        if (targetId === sourceId || directTargets.has(targetId)) {
          continue;
        }

        indirectDeps.push({
          sourceId,
          targetId,
          layer: DependencyLayer.INDIRECT,
          type: DependencyType.IMPORT,
        });
      }
    }
  }

  return dedupeDependencies(indirectDeps);
}

/**
 * Detects circular dependency chains in the direct dependency graph.
 *
 * @param directDeps - Array of direct dependencies.
 * @returns Array of dependencies that form part of a circular chain.
 */
export function detectCircularDependencies(directDeps: CosmosDependency[]): CosmosDependency[] {
  const graph = new Map<string, Set<string>>();
  for (const dep of directDeps) {
    if (!graph.has(dep.sourceId)) {
      graph.set(dep.sourceId, new Set());
    }
    graph.get(dep.sourceId)!.add(dep.targetId);
  }

  const circularDeps: CosmosDependency[] = [];
  const visited = new Set<string>();
  const recursionStack = new Set<string>();
  const seenEdges = new Set<string>();

  function dfs(fileId: string, pathTrace: string[]): void {
    visited.add(fileId);
    recursionStack.add(fileId);

    const neighbors = graph.get(fileId) || new Set();
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        dfs(neighbor, [...pathTrace, neighbor]);
        continue;
      }

      if (!recursionStack.has(neighbor)) {
        continue;
      }

      const edgeKey = `${fileId}|${neighbor}`;
      if (seenEdges.has(edgeKey)) {
        continue;
      }
      seenEdges.add(edgeKey);

      circularDeps.push({
        sourceId: fileId,
        targetId: neighbor,
        layer: DependencyLayer.CIRCULAR,
        type: DependencyType.IMPORT,
      });

      const cycleStart = pathTrace.indexOf(neighbor);
      const cyclePath =
        cycleStart >= 0
          ? [...pathTrace.slice(cycleStart), fileId, neighbor]
          : [...pathTrace, fileId, neighbor];
      logger.warn(`Circular dependency: ${cyclePath.join(' → ')}`);
    }

    recursionStack.delete(fileId);
  }

  for (const fileId of graph.keys()) {
    if (!visited.has(fileId)) {
      dfs(fileId, [fileId]);
    }
  }

  logger.log(`Circular dependencies found: ${circularDeps.length}`);
  return dedupeDependencies(circularDeps);
}

/**
 * Generates a unique key for a pair of file IDs, regardless of order.
 *
 * @param a - The first file ID.
 * @param b - The second file ID.
 * @returns A deterministic string key for the pair.
 */
function pairKey(a: string, b: string): string {
  return [a, b].sort().join('↔');
}

/**
 * Computes Layer 3 connections: files that share a common dependent or common dependency.
 *
 * @param directDeps - Array of direct dependencies.
 * @returns Array of Layer 3 dependencies.
 */
export function computeLayer3Dependencies(directDeps: CosmosDependency[]): CosmosDependency[] {
  const layer3: CosmosDependency[] = [];
  const MAX_LAYER3 = 500;

  const importedBy = new Map<string, Set<string>>();
  const imports = new Map<string, Set<string>>();
  const directPairs = new Set<string>();

  for (const dep of directDeps) {
    if (!importedBy.has(dep.targetId)) {
      importedBy.set(dep.targetId, new Set());
    }
    importedBy.get(dep.targetId)!.add(dep.sourceId);

    if (!imports.has(dep.sourceId)) {
      imports.set(dep.sourceId, new Set());
    }
    imports.get(dep.sourceId)!.add(dep.targetId);

    directPairs.add(pairKey(dep.sourceId, dep.targetId));
  }

  const seenDependentPairs = new Set<string>();
  const seenDependencyPairs = new Set<string>();

  for (const importers of importedBy.values()) {
    const importerList = Array.from(importers);
    for (let i = 0; i < importerList.length; i++) {
      for (let j = i + 1; j < importerList.length; j++) {
        const a = importerList[i];
        const b = importerList[j];
        const key = pairKey(a, b);

        if (directPairs.has(key) || seenDependentPairs.has(key)) {
          continue;
        }

        seenDependentPairs.add(key);
        layer3.push({
          sourceId: a,
          targetId: b,
          layer: DependencyLayer.LAYER3_SHARED_DEPENDENT,
          type: DependencyType.REFERENCE,
        });
      }
    }
  }

  for (const deps of imports.values()) {
    const depList = Array.from(deps);
    for (let i = 0; i < depList.length; i++) {
      for (let j = i + 1; j < depList.length; j++) {
        const a = depList[i];
        const b = depList[j];
        const key = pairKey(a, b);

        if (directPairs.has(key) || seenDependencyPairs.has(key)) {
          continue;
        }

        seenDependencyPairs.add(key);
        layer3.push({
          sourceId: a,
          targetId: b,
          layer: DependencyLayer.LAYER3_SHARED_DEPENDENCY,
          type: DependencyType.REFERENCE,
        });
      }
    }
  }

  if (layer3.length > MAX_LAYER3) {
    logger.warn(`Layer 3 capped at ${MAX_LAYER3} (found ${layer3.length})`);
    return layer3.slice(0, MAX_LAYER3);
  }

  logger.log(`Layer 3 connections: ${layer3.length}`);
  return dedupeDependencies(layer3);
}
