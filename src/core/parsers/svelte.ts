import {
  CosmosDependency,
  DependencyType,
  DependencyReferenceKind,
  DependencyResolutionKind,
  DependencyLayer,
} from '../../types';
import { LanguageParser, ParserContext, createDirectDependency } from './types';
import { normalizePath } from './utils';
import { JavaScriptParser } from './javascript';
import { HTML_COMMENTS, stripComments } from './sanitize';

/**
 * Parser for Svelte files to extract dependencies from scripts and components.
 */
export class SvelteParser implements LanguageParser {
  /** Supported file extensions for this parser. */
  extensions = ['svelte'];

  /** Internal JavaScript parser for processing script tags. */
  private jsParser = new JavaScriptParser();

  /**
   * Parses Svelte content to find dependencies in <script> tags and component usage in template.
   * @param context The parser context containing file content and settings.
   * @returns An array of extracted dependencies.
   */
  parse(context: ParserContext): CosmosDependency[] {
    const { content, fileId, normalizedFileIds } = context;
    const deps: CosmosDependency[] = [];
    const sourceDir = normalizePath(fileId).replace(/\/[^\/]+$/, '');
    const scannable = stripComments(content, HTML_COMMENTS);

    const scriptRegex = /<script[^>]*>([\s\S]*?)<\/script>/g;
    let scriptMatch: RegExpExecArray | null;
    while ((scriptMatch = scriptRegex.exec(scannable)) !== null) {
      deps.push(...this.jsParser.parse({ ...context, content: scriptMatch[1] }));
    }

    const tagRegex = /<([A-Z][a-zA-Z0-9]+)/g;
    let match: RegExpExecArray | null;
    while ((match = tagRegex.exec(scannable)) !== null) {
      const name = match[1];
      const candidates = [`${sourceDir}/${name}.svelte`, `${sourceDir}/components/${name}.svelte`];
      for (const c of candidates) {
        const resolved = normalizedFileIds[normalizePath(c)];
        if (resolved && resolved !== fileId) {
          deps.push({
            sourceId: fileId,
            targetId: resolved,
            layer: DependencyLayer.DIRECT,
            type: DependencyType.REFERENCE,
            specifier: name,
            referenceKind: DependencyReferenceKind.HTML_ATTRIBUTE,
            resolvedBy: DependencyResolutionKind.RELATIVE,
          });
          break;
        }
      }
    }

    return deps;
  }
}
