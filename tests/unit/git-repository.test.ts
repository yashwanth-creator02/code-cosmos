import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { findGitRepository } from '../../src/core/gitReader';

const repo = (root: string) => ({ rootUri: { fsPath: path.resolve(root) } });

describe('findGitRepository', () => {
  it('returns the repo when its root equals the workspace root', () => {
    const r = repo('/project');
    expect(findGitRepository([r], path.resolve('/project'))).toBe(r);
  });

  it('returns the repo containing a nested workspace root', () => {
    const r = repo('/project');
    expect(findGitRepository([r], path.resolve('/project/packages/app'))).toBe(r);
  });

  it('picks the deepest repo when repos are nested', () => {
    const outer = repo('/project');
    const inner = repo('/project/packages/app');
    expect(findGitRepository([outer, inner], path.resolve('/project/packages/app'))).toBe(inner);
    expect(findGitRepository([inner, outer], path.resolve('/project/packages/app'))).toBe(inner);
  });

  it('does not match a sibling directory with a shared prefix', () => {
    const r = repo('/project');
    expect(findGitRepository([r], path.resolve('/project2'))).toBeUndefined();
  });

  it('returns undefined when no repo contains the workspace', () => {
    const r = repo('/elsewhere');
    expect(findGitRepository([r], path.resolve('/project'))).toBeUndefined();
  });
});
