import { describe, expect, it } from 'vitest';
import {
  CosmosCacheData,
  FingerprintResult,
  selectReusableFileDeps,
} from '../../src/core/cosmosCache';
import { CosmosDependency, DependencyLayer, DependencyType } from '../../src/types';

function dep(sourceId: string, targetId: string): CosmosDependency {
  return {
    sourceId,
    targetId,
    layer: DependencyLayer.DIRECT,
    type: DependencyType.IMPORT,
  };
}

function makeCache(): CosmosCacheData {
  return {
    version: 2,
    projectId: 'p',
    lastFullParse: '',
    lastKnownGitHead: null,
    fileManifest: {
      'a.ts': { size: 10, mtimeMs: 1 },
      'b.ts': { size: 20, mtimeMs: 2 },
    },
    directDependencies: {
      'a.ts': [dep('a.ts', 'b.ts')],
      'b.ts': [],
    },
    settingsSignature: 'sig',
    data: {} as never,
  };
}

function makeCurrent(
  manifest: FingerprintResult['manifest'] = {
    'a.ts': { size: 10, mtimeMs: 1 },
    'b.ts': { size: 20, mtimeMs: 2 },
  }
): FingerprintResult {
  return { manifest, gitHead: null };
}

describe('selectReusableFileDeps', () => {
  it('reuses dependencies for unchanged files only', () => {
    const reusable = selectReusableFileDeps(
      makeCache(),
      makeCurrent({
        'a.ts': { size: 10, mtimeMs: 1 },
        'b.ts': { size: 99, mtimeMs: 2 },
      }),
      'sig'
    );

    expect(reusable).toBeDefined();
    expect(reusable?.['a.ts']).toEqual([dep('a.ts', 'b.ts')]);
    expect(reusable?.['b.ts']).toBeUndefined();
  });

  it('rejects reuse when resolution settings changed', () => {
    expect(selectReusableFileDeps(makeCache(), makeCurrent(), 'other-sig')).toBeUndefined();
  });

  it('rejects reuse when the file set changed', () => {
    const added = selectReusableFileDeps(
      makeCache(),
      makeCurrent({
        'a.ts': { size: 10, mtimeMs: 1 },
        'b.ts': { size: 20, mtimeMs: 2 },
        'c.ts': { size: 5, mtimeMs: 3 },
      }),
      'sig'
    );
    expect(added).toBeUndefined();

    const removed = selectReusableFileDeps(
      makeCache(),
      makeCurrent({ 'a.ts': { size: 10, mtimeMs: 1 } }),
      'sig'
    );
    expect(removed).toBeUndefined();
  });
});
