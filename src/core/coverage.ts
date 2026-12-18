// src/core/coverage.ts
//
// Pure coverage report parsing. LCOV and Cobertura paths are normalized to
// the same absolute key format used by `CosmosFile.path` so lookups in
// `buildAllWorkspaces` match regardless of whether the report emitted relative
// or absolute paths.

import * as path from 'path';

/**
 * Normalizes an absolute file path into the key used for coverage lookups.
 * Windows paths are compared case-insensitively because drive-letter casing
 * differs between tools.
 */
export function coverageKey(filePath: string): string {
  const normalized = path.normalize(path.resolve(filePath));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/**
 * Resolves a path from a coverage report (absolute or relative to the
 * workspace root) to a coverage key.
 */
export function resolveCoveragePath(rawPath: string, workspaceRoot: string): string {
  const trimmed = rawPath.trim();
  const absolute = path.isAbsolute(trimmed) ? trimmed : path.resolve(workspaceRoot, trimmed);
  return coverageKey(absolute);
}

/** Parses an LCOV report into `coverageMap`, keyed by normalized absolute path. */
export function parseLcov(
  content: string,
  workspaceRoot: string,
  coverageMap: Map<string, number> = new Map()
): Map<string, number> {
  const lines = content.split(/\r?\n/);
  let currentPath = '';
  let found = 0;
  let hit = 0;

  const flush = () => {
    if (currentPath && found > 0) {
      coverageMap.set(resolveCoveragePath(currentPath, workspaceRoot), (hit / found) * 100);
    }
    currentPath = '';
    found = 0;
    hit = 0;
  };

  for (const line of lines) {
    if (line.startsWith('SF:')) {
      flush();
      currentPath = line.slice(3).trim();
    } else if (line.startsWith('DA:')) {
      // DA:<line>,<hitCount>[,<checksum>][,<branchCount>,<branchHitCount>]
      const parts = line.slice(3).split(',');
      const hits = Number.parseInt(parts[1] ?? '0', 10);
      found++;
      if (hits > 0) {
        hit++;
      }
    } else if (line.startsWith('BRDA:')) {
      // BRDA:<line>,<block>,<branch>,<hitCount>
      const parts = line.slice(5).split(',');
      const hits = Number.parseInt(parts[3] ?? '0', 10);
      found++;
      if (hits > 0) {
        hit++;
      }
    } else if (line.startsWith('end_of_record')) {
      flush();
    }
  }
  flush();
  return coverageMap;
}

/** Decodes the XML entities that commonly appear in Cobertura filename attributes. */
function decodeXmlAttr(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Parses a Cobertura XML report into `coverageMap`, keyed by normalized absolute path. */
export function parseCobertura(
  content: string,
  workspaceRoot: string,
  coverageMap: Map<string, number> = new Map()
): Map<string, number> {
  const classRegex = /<class\s+([^>]*?)>/g;
  let match: RegExpExecArray | null;
  while ((match = classRegex.exec(content)) !== null) {
    const attrs = match[1];
    const fileMatch = /filename="([^"]*)"/.exec(attrs);
    if (!fileMatch) {
      continue;
    }

    let percentage: number | null = null;
    const rateMatch = /line-rate="([^"]*)"/.exec(attrs);
    if (rateMatch) {
      const rate = Number.parseFloat(rateMatch[1]);
      if (!Number.isNaN(rate)) {
        percentage = rate * 100;
      }
    }
    if (percentage === null) {
      const covered = /lines-covered="(\d+)"/.exec(attrs);
      const valid = /lines-valid="(\d+)"/.exec(attrs);
      if (covered && valid) {
        const total = Number.parseInt(valid[1], 10);
        if (total > 0) {
          percentage = (Number.parseInt(covered[1], 10) / total) * 100;
        }
      }
    }

    if (percentage !== null) {
      coverageMap.set(
        resolveCoveragePath(decodeXmlAttr(fileMatch[1]), workspaceRoot),
        percentage
      );
    }
  }
  return coverageMap;
}
