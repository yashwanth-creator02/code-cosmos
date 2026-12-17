import { describe, expect, it } from 'vitest';
import {
  extractAliasesFromPaths,
  extractGoModule,
  parseJsonConfig,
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
