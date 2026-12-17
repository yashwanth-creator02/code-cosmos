import {
  CosmosDependency,
  DependencyType,
  DependencyReferenceKind,
  DependencyResolutionKind,
  DependencyLayer,
} from '../../types';
import * as path from 'path';
import { LanguageParser, ParserContext, createDirectDependency } from './types';
import { normalizePath, getPosition } from './utils';
import { C_STYLE_COMMENTS, stripComments } from './sanitize';

/**
 * Parser for Go source files.
 * Extracts relative imports and imports within the module declared in go.mod.
 */
export class GoParser implements LanguageParser {
  /**
   * The list of file extensions supported by this parser.
   */
  extensions = ['go'];

  /**
   * Parses the content of a Go file to find its import dependencies.
   * @param context The parser context containing file content and metadata.
   * @returns An array of detected dependencies.
   */
  parse(context: ParserContext): CosmosDependency[] {
    const { content, fileId, normalizedFileIds, settings } = context;
    const deps: CosmosDependency[] = [];
    const sourceDir = normalizePath(fileId).replace(/\/[^\/]+$/, '');
    const scannable = stripComments(content, C_STYLE_COMMENTS);
    const imports = new Map<string, number>();

    const blockRegex = /\bimport\s*\(([\s\S]*?)\)/g;
    let blockMatch: RegExpExecArray | null;
    while ((blockMatch = blockRegex.exec(scannable)) !== null) {
      const body = blockMatch[1];
      const quotedRegex = /(?:[\w.]+\s+)?["`]([^"`]+)["`]/g;
      let quoted: RegExpExecArray | null;
      while ((quoted = quotedRegex.exec(body)) !== null) {
        imports.set(quoted[1], blockMatch.index + blockMatch[0].indexOf(body) + quoted.index);
      }
    }

    const singleRegex = /\bimport\s+(?:[\w.]+\s+)?["`]([^"`]+)["`]/g;
    let singleMatch: RegExpExecArray | null;
    while ((singleMatch = singleRegex.exec(scannable)) !== null) {
      imports.set(singleMatch[1], singleMatch.index);
    }

    for (const [importPath, index] of imports) {
      const resolved = this.resolveGoImport(
        importPath,
        sourceDir,
        settings.goModule,
        normalizedFileIds
      );
      if (!resolved || resolved === fileId) {
        continue;
      }

      const pos = getPosition(content, index);
      deps.push(
        createDirectDependency(
          fileId,
          resolved,
          DependencyType.IMPORT,
          importPath,
          DependencyReferenceKind.STATIC_IMPORT,
          DependencyResolutionKind.RELATIVE,
          pos.line,
          pos.character
        )
      );
    }

    return deps;
  }

  /**
   * Resolves a Go import path to the first `.go` file in the imported directory.
   * @private
   */
  private resolveGoImport(
    importPath: string,
    sourceDir: string,
    goModule: string | undefined,
    normalizedFileIds: Record<string, string>
  ): string | null {
    let candidateDir: string | null = null;

    if (importPath.startsWith('.')) {
      candidateDir = normalizePath(path.posix.join(sourceDir, importPath));
    } else if (goModule) {
      const prefix = `${goModule}/`;
      if (importPath.startsWith(prefix)) {
        candidateDir = normalizePath(importPath.slice(prefix.length));
      }
    }

    if (!candidateDir) {
      return null;
    }

    for (const [norm, orig] of Object.entries(normalizedFileIds)) {
      if (norm.startsWith(candidateDir + '/') && norm.endsWith('.go')) {
        return orig;
      }
    }

    return null;
  }
}
