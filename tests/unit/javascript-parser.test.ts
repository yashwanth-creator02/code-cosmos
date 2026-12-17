import { describe, expect, it } from 'vitest';
import { JavaScriptParser } from '../../src/core/parsers/javascript';
import { ParserContext } from '../../src/core/parsers/types';
import { DependencyReferenceKind, DependencyType } from '../../src/types';

const FILES = [
  'src/a.ts',
  'src/b.ts',
  'src/c.ts',
  'src/d.ts',
  'src/e.tsx',
  'src/f.ts',
  'src/g.ts',
  'src/h.ts',
];

function makeContext(content: string, fileId = 'src/a.ts'): ParserContext {
  const normalizedFileIds: Record<string, string> = {};
  for (const id of FILES) {
    normalizedFileIds[id] = id;
  }
  return {
    fileId,
    content,
    settings: { aliases: {} },
    normalizedFileIds,
    javaPackageIndex: new Map(),
  };
}

const parser = new JavaScriptParser();

describe('JavaScriptParser (AST)', () => {
  it('ignores import-like text inside string literals and comments', () => {
    const content = `
      // import x from './b';
      const text = "import y from './b'";
      const text2 = 'require("./b")';
      import { c } from './c';
    `;
    const deps = parser.parse(makeContext(content));
    expect(deps).toHaveLength(1);
    expect(deps[0].targetId).toBe('src/c.ts');
    expect(deps[0].referenceKind).toBe(DependencyReferenceKind.STATIC_IMPORT);
  });

  it('extracts require, require.resolve, dynamic import and re-export', () => {
    const content = `
      const b = require('./b');
      const c = require.resolve('./c');
      const d = import('./d');
      export { x } from './f';
      export * from './g';
    `;
    const deps = parser.parse(makeContext(content));
    const byTarget = Object.fromEntries(deps.map((d) => [d.targetId, d]));
    expect(byTarget['src/b.ts'].referenceKind).toBe(DependencyReferenceKind.COMMONJS_REQUIRE);
    expect(byTarget['src/b.ts'].type).toBe(DependencyType.IMPORT);
    expect(byTarget['src/c.ts'].referenceKind).toBe(DependencyReferenceKind.COMMONJS_REQUIRE);
    expect(byTarget['src/c.ts'].type).toBe(DependencyType.REFERENCE);
    expect(byTarget['src/d.ts'].referenceKind).toBe(DependencyReferenceKind.DYNAMIC_IMPORT);
    expect(byTarget['src/f.ts'].referenceKind).toBe(DependencyReferenceKind.RE_EXPORT);
    expect(byTarget['src/g.ts'].referenceKind).toBe(DependencyReferenceKind.RE_EXPORT);
    expect(deps).toHaveLength(5);
  });

  it('extracts jest/vi mocks and new URL(..., import.meta.url)', () => {
    const content = `
      jest.mock('./b');
      vi.requireMock('./c');
      const asset = new URL('./d', import.meta.url);
    `;
    const deps = parser.parse(makeContext(content));
    const byTarget = Object.fromEntries(deps.map((d) => [d.targetId, d]));
    expect(byTarget['src/b.ts'].referenceKind).toBe(DependencyReferenceKind.TEST_MOCK);
    expect(byTarget['src/c.ts'].referenceKind).toBe(DependencyReferenceKind.TEST_MOCK);
    expect(byTarget['src/d.ts'].referenceKind).toBe(DependencyReferenceKind.IMPORT_META_URL);
    expect(deps).toHaveLength(3);
  });

  it('parses TSX without losing imports', () => {
    const content = `
      import { b } from './b';
      export const App = () => <div className="x">{b}</div>;
    `;
    const deps = parser.parse(makeContext(content, 'src/e.tsx'));
    expect(deps.map((d) => d.targetId)).toEqual(['src/b.ts']);
  });

  it('reports 1-based line and character for dependencies', () => {
    const content = `const x = 1;\nimport { b } from './b';\n`;
    const deps = parser.parse(makeContext(content));
    expect(deps[0].line).toBe(2);
  });
});
