import { describe, expect, it } from 'vitest';
import { appendGitIgnoreEntries } from '../../src/core/cosmosFile';

describe('appendGitIgnoreEntries', () => {
  it('adds both entries with a header to an empty file', () => {
    const result = appendGitIgnoreEntries('');
    expect(result).toContain('.cosmos\n');
    expect(result).toContain('.cosmos.cache\n');
    expect(result).toContain('# Code Cosmos');
  });

  it('does not duplicate .cosmos but still adds .cosmos.cache', () => {
    const existing = 'node_modules\n.cosmos\n';
    const result = appendGitIgnoreEntries(existing);
    expect(result.match(/^\.cosmos$/gm)).toHaveLength(1);
    expect(result).toContain('.cosmos.cache');
  });

  it('recognises a leading-slash form as already ignored', () => {
    const existing = '/.cosmos\n/.cosmos.cache\n';
    expect(appendGitIgnoreEntries(existing)).toBe(existing);
  });

  it('leaves content untouched when both entries exist', () => {
    const existing = '.cosmos\n.cosmos.cache\n';
    expect(appendGitIgnoreEntries(existing)).toBe(existing);
  });

  it('inserts a newline when the file has no trailing newline', () => {
    const result = appendGitIgnoreEntries('dist');
    expect(result.startsWith('dist\n')).toBe(true);
    expect(result).toContain('.cosmos.cache');
  });
});
