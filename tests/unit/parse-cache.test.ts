import { describe, expect, it } from 'vitest';
import { DependencyParseCache } from '../../src/core/parseCache';

const deps = [
  {
    sourceId: 'a.ts',
    targetId: 'b.ts',
    layer: 'direct' as never,
    type: 'import' as never,
    specifier: './b',
    referenceKind: 'static_import' as never,
    resolvedBy: 'relative' as never,
  },
];

describe('DependencyParseCache', () => {
  it('returns cached deps while file stat is unchanged', () => {
    const cache = new DependencyParseCache();
    cache.prepare(['a.ts', 'b.ts'], 'settings');
    cache.set('a.ts', 100, 50, deps);

    expect(cache.get('a.ts', 100, 50)).toBe(deps);
    expect(cache.get('a.ts', 101, 50)).toBeUndefined();
    expect(cache.get('a.ts', 100, 51)).toBeUndefined();
  });

  it('clears when the file set changes', () => {
    const cache = new DependencyParseCache();
    cache.prepare(['a.ts', 'b.ts'], 'settings');
    cache.set('a.ts', 100, 50, deps);

    cache.prepare(['a.ts', 'b.ts', 'c.ts'], 'settings');
    expect(cache.get('a.ts', 100, 50)).toBeUndefined();
  });

  it('clears when parser settings change', () => {
    const cache = new DependencyParseCache();
    cache.prepare(['a.ts'], 'settings-a');
    cache.set('a.ts', 100, 50, deps);

    cache.prepare(['a.ts'], 'settings-b');
    expect(cache.get('a.ts', 100, 50)).toBeUndefined();
  });

  it('keeps entries when prepare is called with the same inputs', () => {
    const cache = new DependencyParseCache();
    cache.prepare(['a.ts', 'b.ts'], 'settings');
    cache.set('a.ts', 100, 50, deps);

    cache.prepare(['b.ts', 'a.ts'], 'settings');
    expect(cache.get('a.ts', 100, 50)).toBe(deps);
  });
});
