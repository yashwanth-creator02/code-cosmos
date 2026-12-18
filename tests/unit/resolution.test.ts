import { describe, expect, it } from 'vitest';
import { resolveImport, tryResolveCandidate } from '../../src/core/parsers/utils';

const FILES = [
  'src/index.ts',
  'src/utils.ts',
  'src/components/button.tsx',
  'src/components/index.ts',
  'src/app/routes.ts',
  'pkg/__init__.py',
  'pkg/helpers.py',
];

function makeIndex(ids: string[] = FILES): Record<string, string> {
  return Object.fromEntries(ids.map((id) => [id, id]));
}

describe('resolveImport', () => {
  it('resolves relative imports with extension inference', () => {
    const resolved = resolveImport('./utils', 'src/index.ts', { aliases: {} }, makeIndex());
    expect(resolved?.targetId).toBe('src/utils.ts');
    expect(resolved?.resolvedBy).toBe('relative');
  });

  it('resolves directory barrel imports', () => {
    const resolved = resolveImport(
      './components',
      'src/index.ts',
      { aliases: {} },
      makeIndex()
    );
    expect(resolved?.targetId).toBe('src/components/index.ts');
  });

  it('resolves Python package __init__.py', () => {
    expect(tryResolveCandidate('pkg', makeIndex())).toBe('pkg/__init__.py');
    expect(tryResolveCandidate('pkg/helpers', makeIndex())).toBe('pkg/helpers.py');
  });

  it('tries every target of a multi-target alias until one exists', () => {
    const settings = {
      aliases: { '@/*': ['missing/*', 'src/*'] },
    };
    const resolved = resolveImport('@/utils', 'src/index.ts', settings, makeIndex());
    expect(resolved?.targetId).toBe('src/utils.ts');
    expect(resolved?.resolvedBy).toBe('alias');
  });

  it('supports single-string alias values', () => {
    const settings = { aliases: { '@': 'src' } };
    const resolved = resolveImport('@/utils', 'src/index.ts', settings, makeIndex());
    expect(resolved?.targetId).toBe('src/utils.ts');
  });

  it('resolves baseUrl imports', () => {
    const settings = { aliases: {}, baseUrl: 'src' };
    const resolved = resolveImport('utils', 'app/other.ts', settings, makeIndex());
    expect(resolved?.targetId).toBe('src/utils.ts');
  });

  it('resolves workspace-root relative imports when allowed', () => {
    const resolved = resolveImport(
      'src/components/button',
      'app/page.ts',
      { aliases: {} },
      makeIndex(),
      true
    );
    expect(resolved?.targetId).toBe('src/components/button.tsx');
  });

  it('ignores external specifiers', () => {
    expect(resolveImport('react', 'src/index.ts', { aliases: {} }, makeIndex())).toBeNull();
  });

  it('resolves aliases whose target climbs out of a subdirectory', () => {
    const index = {
      'src/index.ts': 'src/index.ts',
      '../shared/utils.ts': 'shared:utils.ts',
    };
    const resolved = resolveImport(
      '@shared/utils',
      'src/index.ts',
      { aliases: { '@shared/*': ['../shared/*'] } },
      index
    );
    expect(resolved?.targetId).toBe('shared:utils.ts');
  });

  it('strips query/hash decorations', () => {
    const resolved = resolveImport(
      './utils?raw',
      'src/index.ts',
      { aliases: {} },
      makeIndex()
    );
    expect(resolved?.targetId).toBe('src/utils.ts');
  });
});
