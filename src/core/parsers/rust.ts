import {
  CosmosDependency,
  DependencyType,
  DependencyReferenceKind,
  DependencyResolutionKind,
  DependencyLayer,
} from '../../types';
import { LanguageParser, ParserContext, createDirectDependency } from './types';
import { normalizePath } from './utils';
import { C_STYLE_COMMENTS, stripComments } from './sanitize';

/**
 * Parser for Rust files to extract module dependencies.
 */
export class RustParser implements LanguageParser {
  /** Supported file extensions for this parser. */
  extensions = ['rs'];

  /**
   * Parses Rust content to find 'mod' declarations.
   * @param context The parser context containing file content and settings.
   * @returns An array of extracted dependencies.
   */
  parse(context: ParserContext): CosmosDependency[] {
    const { content, fileId, normalizedFileIds } = context;
    const deps: CosmosDependency[] = [];
    const sourceDir = normalizePath(fileId).replace(/\/[^\/]+$/, '');

    const scannable = stripComments(content, C_STYLE_COMMENTS);
    const modRegex = /^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm;
    let match: RegExpExecArray | null;
    while ((match = modRegex.exec(scannable)) !== null) {
      const modName = match[1];
      const candidates = [`${sourceDir}/${modName}.rs`, `${sourceDir}/${modName}/mod.rs`];
      for (const candidate of candidates) {
        const resolved = normalizedFileIds[candidate];
        if (resolved && resolved !== fileId) {
          deps.push({
            sourceId: fileId,
            targetId: resolved,
            layer: DependencyLayer.DIRECT,
            type: DependencyType.IMPORT,
            specifier: modName,
            referenceKind: DependencyReferenceKind.STATIC_IMPORT,
            resolvedBy: DependencyResolutionKind.RELATIVE,
          });
          break;
        }
      }
    }

    return deps;
  }
}
