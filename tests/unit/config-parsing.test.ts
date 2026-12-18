import { describe, expect, it } from 'vitest';
import * as path from 'path';
import {
  extractAliasesFromPaths,
  extractGoModule,
  parseConfigWithExtends,
  parseJsonConfig,
  resolveExtendsPaths,
} from '../../src/core/dependencyParser';

describe('parseJsonConfig', () => {
  it('parses JSON with line and block comments', () => {
    const raw = `{
      // comment
      "compilerOptions": {
        "baseUrl": "src", /* inline */
        "paths": { "@/*": ["src/*"] }
      }
    }`;
    const parsed = parseJsonConfig(raw);
    expect(parsed.compilerOptions.baseUrl).toBe('src');
  });

  it('returns null for invalid JSON', () => {
    expect(parseJsonConfig('{ not json')).toBeNull();
  });
});

describe('extractAliasesFromPaths', () => {
  it('normalizes a single target string', () => {
    expect(extractAliasesFromPaths({ '@/*': ['./src/*'] })).toEqual({ '@/*': 'src/*' });
  });

  it('keeps all targets for multi-target paths', () => {
    expect(
      extractAliasesFromPaths({
        '~/*': ['missing/*', './src/*'],
        'empty/*': [],
        'bad/*': [123],
      })
    ).toEqual({ '~/*': ['missing/*', 'src/*'] });
  });
});

describe('parseConfigWithExtends', () => {
  const workspaceRoot = path.resolve('/repo');
  const toKey = (relative: string) => path.join(workspaceRoot, relative).replace(/\\/g, '/');

  function makeReader(files: Record<string, string>) {
    const normalized = Object.fromEntries(
      Object.entries(files).map(([key, value]) => [toKey(key), value])
    );
    return async (absolutePath: string) => {
      return normalized[absolutePath.replace(/\\/g, '/')] ?? null;
    };
  }

  it('inherits compilerOptions from a relative base config', async () => {
    const parsed = await parseConfigWithExtends(
      path.join(workspaceRoot, 'tsconfig.json'),
      workspaceRoot,
      makeReader({
        'tsconfig.json': JSON.stringify({
          extends: './tsconfig.base.json',
          compilerOptions: { jsx: 'react-jsx' },
        }),
        'tsconfig.base.json': JSON.stringify({
          compilerOptions: {
            baseUrl: './src',
            paths: { '@/*': ['*'] },
          },
        }),
      })
    );

    expect(parsed.compilerOptions.jsx).toBe('react-jsx');
    expect(parsed.compilerOptions.paths).toEqual({ '@/*': ['*'] });
    expect(parsed.compilerOptions.baseUrl).toBe(path.join(workspaceRoot, 'src'));
  });

  it('lets child compilerOptions override the base and supports cycle guards', async () => {
    const parsed = await parseConfigWithExtends(
      path.join(workspaceRoot, 'tsconfig.json'),
      workspaceRoot,
      makeReader({
        'tsconfig.json': JSON.stringify({
          extends: './base',
          compilerOptions: { strict: false },
        }),
        'base.json': JSON.stringify({
          extends: './tsconfig.json',
          compilerOptions: { strict: true, target: 'ES2022' },
        }),
      })
    );

    expect(parsed.compilerOptions.strict).toBe(false);
    expect(parsed.compilerOptions.target).toBe('ES2022');
  });

  it('resolves node_modules extends and returns null for missing files', async () => {
    const candidates = resolveExtendsPaths(
      path.join(workspaceRoot, 'tsconfig.json'),
      '@acme/tsconfig',
      workspaceRoot
    );
    const normalizedCandidates = candidates.map((candidate) => candidate.replace(/\\/g, '/'));
    expect(normalizedCandidates[0]).toBe(toKey('node_modules/@acme/tsconfig'));
    expect(normalizedCandidates).toContain(toKey('node_modules/@acme/tsconfig/tsconfig.json'));

    const parsed = await parseConfigWithExtends(
      path.join(workspaceRoot, 'tsconfig.json'),
      workspaceRoot,
      makeReader({
        'tsconfig.json': JSON.stringify({
          extends: '@acme/tsconfig/base.json',
          compilerOptions: {},
        }),
        'node_modules/@acme/tsconfig/base.json': JSON.stringify({
          compilerOptions: { paths: { '#/*': ['lib/*'] } },
        }),
      })
    );
    expect(parsed.compilerOptions.paths).toEqual({ '#/*': ['lib/*'] });

    const missing = await parseConfigWithExtends(
      path.join(workspaceRoot, 'tsconfig.json'),
      workspaceRoot,
      makeReader({})
    );
    expect(missing).toBeNull();
  });

  it('loads shared bases through every branch of a diamond extends graph', async () => {
    const parsed = await parseConfigWithExtends(
      path.join(workspaceRoot, 'tsconfig.json'),
      workspaceRoot,
      makeReader({
        'tsconfig.json': JSON.stringify({ extends: ['./b.json', './c.json'] }),
        'b.json': JSON.stringify({
          extends: './base.json',
          compilerOptions: { strict: false, paths: { '@b/*': ['b/*'] } },
        }),
        'c.json': JSON.stringify({
          extends: './base.json',
          compilerOptions: { jsx: 'react-jsx' },
        }),
        'base.json': JSON.stringify({
          compilerOptions: { baseUrl: './shared', strict: true },
        }),
      })
    );
    // c inherits base.json too, so its inherited `strict: true` must be applied
    // after b's override (later entries in an extends array win).
    expect(parsed.compilerOptions.strict).toBe(true);
    expect(parsed.compilerOptions.jsx).toBe('react-jsx');
    expect(parsed.compilerOptions.paths).toEqual({ '@b/*': ['b/*'] });
    expect(parsed.compilerOptions.baseUrl).toBe(path.join(workspaceRoot, 'shared'));
  });
});

describe('extractGoModule', () => {
  it('reads the module path', () => {
    expect(extractGoModule('module github.com/acme/app\n\ngo 1.22\n')).toBe(
      'github.com/acme/app'
    );
  });

  it('returns undefined without a module directive', () => {
    expect(extractGoModule('go 1.22\n')).toBeUndefined();
  });
});
