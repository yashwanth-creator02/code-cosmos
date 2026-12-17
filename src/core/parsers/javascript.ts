import * as ts from 'typescript';
import { CosmosDependency, DependencyType, DependencyReferenceKind } from '../../types';
import { LanguageParser, ParserContext, createDirectDependency } from './types';
import { resolveImport, getPosition } from './utils';

/** Call names on `jest` / `vi` that take a module specifier as their first argument. */
const TEST_MOCK_FNS = new Set(['mock', 'doMock', 'unmock', 'requireActual', 'requireMock']);

/**
 * Picks the TypeScript parser script kind for a file ID.
 * @param fileId The file ID / path.
 * @returns The matching ScriptKind.
 */
function getScriptKind(fileId: string): ts.ScriptKind {
  const lower = fileId.toLowerCase();
  if (lower.endsWith('.tsx')) {
    return ts.ScriptKind.TSX;
  }
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) {
    return ts.ScriptKind.TS;
  }
  if (
    lower.endsWith('.jsx') ||
    lower.endsWith('.js') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.cjs')
  ) {
    return ts.ScriptKind.JSX;
  }
  // .vue / .svelte script blocks and anything else: plain TypeScript syntax.
  return ts.ScriptKind.TS;
}

/**
 * Returns the string value of an AST node when it is a string literal or
 * no-substitution template literal, otherwise undefined.
 * @param node The AST node to inspect.
 * @returns The literal text or undefined.
 */
function getStringLiteral(node: ts.Node | undefined): string | undefined {
  if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
    return node.text;
  }
  return undefined;
}

/**
 * Parser for JavaScript and TypeScript files (including JSX/TSX).
 * Uses the TypeScript compiler API to walk the AST, so import-like text inside
 * strings or comments is never mistaken for a dependency. Supports ES modules,
 * CommonJS, dynamic imports, `new URL(..., import.meta.url)`, and test mocks.
 */
export class JavaScriptParser implements LanguageParser {
  /**
   * File extensions supported by this parser.
   */
  extensions = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs'];

  /**
   * Parses JavaScript/TypeScript content to find file dependencies.
   *
   * @param context The parser context containing file content and resolution settings.
   * @returns An array of discovered dependencies.
   */
  parse(context: ParserContext): CosmosDependency[] {
    const { content, fileId, settings, normalizedFileIds } = context;
    const deps: CosmosDependency[] = [];
    const sourceFile = ts.createSourceFile(
      fileId,
      content,
      ts.ScriptTarget.Latest,
      true,
      getScriptKind(fileId)
    );

    const addDep = (
      specifier: string,
      type: DependencyType,
      referenceKind: DependencyReferenceKind,
      posIndex: number
    ): void => {
      const resolved = resolveImport(specifier, fileId, settings, normalizedFileIds);
      if (!resolved) {
        return;
      }
      const pos = getPosition(content, posIndex);
      deps.push(
        createDirectDependency(
          fileId,
          resolved.targetId,
          type,
          specifier,
          referenceKind,
          resolved.resolvedBy,
          pos.line,
          pos.character
        )
      );
    };

    // Triple-slash directives (`/// <reference path="..." />`) are collected
    // by the parser into sourceFile.referencedFiles.
    for (const ref of sourceFile.referencedFiles) {
      addDep(ref.fileName, DependencyType.REFERENCE, DependencyReferenceKind.TRIPLE_SLASH, ref.pos);
    }

    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node)) {
        const specifier = getStringLiteral(node.moduleSpecifier);
        if (specifier !== undefined) {
          addDep(
            specifier,
            DependencyType.IMPORT,
            DependencyReferenceKind.STATIC_IMPORT,
            node.getStart(sourceFile)
          );
        }
      } else if (ts.isExportDeclaration(node)) {
        const specifier = getStringLiteral(node.moduleSpecifier);
        if (specifier !== undefined) {
          addDep(
            specifier,
            DependencyType.IMPORT,
            DependencyReferenceKind.RE_EXPORT,
            node.getStart(sourceFile)
          );
        }
      } else if (ts.isCallExpression(node)) {
        this.visitCallExpression(node, sourceFile, addDep);
      } else if (ts.isNewExpression(node)) {
        if (
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'URL' &&
          node.arguments &&
          node.arguments.length >= 2
        ) {
          const specifier = getStringLiteral(node.arguments[0]);
          const second = node.arguments[1];
          const isImportMetaUrl =
            ts.isPropertyAccessExpression(second) &&
            second.name.text === 'url' &&
            ts.isMetaProperty(second.expression) &&
            second.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
            second.expression.name.text === 'meta';
          if (specifier !== undefined && isImportMetaUrl) {
            addDep(
              specifier,
              DependencyType.REFERENCE,
              DependencyReferenceKind.IMPORT_META_URL,
              node.getStart(sourceFile)
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return deps;
  }

  /**
   * Handles call-expression dependency forms: require, require.resolve,
   * dynamic import(), and jest/vi test mocks.
   */
  private visitCallExpression(
    node: ts.CallExpression,
    sourceFile: ts.SourceFile,
    addDep: (
      specifier: string,
      type: DependencyType,
      referenceKind: DependencyReferenceKind,
      posIndex: number
    ) => void
  ): void {
    const specifier = getStringLiteral(node.arguments[0]);
    if (specifier === undefined) {
      return;
    }
    const expr = node.expression;
    const pos = node.getStart(sourceFile);

    if (expr.kind === ts.SyntaxKind.ImportKeyword) {
      addDep(
        specifier,
        DependencyType.IMPORT,
        DependencyReferenceKind.DYNAMIC_IMPORT,
        pos
      );
      return;
    }

    if (ts.isIdentifier(expr) && expr.text === 'require') {
      addDep(
        specifier,
        DependencyType.IMPORT,
        DependencyReferenceKind.COMMONJS_REQUIRE,
        pos
      );
      return;
    }

    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      ts.isIdentifier(expr.name)
    ) {
      const objectName = expr.expression.text;
      const methodName = expr.name.text;

      if (objectName === 'require' && methodName === 'resolve') {
        addDep(
          specifier,
          DependencyType.REFERENCE,
          DependencyReferenceKind.COMMONJS_REQUIRE,
          pos
        );
        return;
      }

      if ((objectName === 'jest' || objectName === 'vi') && TEST_MOCK_FNS.has(methodName)) {
        addDep(
          specifier,
          DependencyType.REFERENCE,
          DependencyReferenceKind.TEST_MOCK,
          pos
        );
      }
    }
  }
}
