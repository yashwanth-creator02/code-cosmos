import { describe, expect, it } from 'vitest';
import * as path from 'path';
import {
  coverageKey,
  parseCobertura,
  parseLcov,
  resolveCoveragePath,
} from '../../src/core/coverage';

const root = path.resolve('/repo');

describe('parseLcov', () => {
  it('resolves relative SF paths against the workspace root and computes percentages', () => {
    const map = parseLcov(
      [
        'SF:src/a.ts',
        'DA:1,1',
        'DA:2,0',
        'BRDA:3,0,0,1',
        'BRDA:3,0,1,0',
        'end_of_record',
        `SF:${path.join(root, 'src', 'b.ts')}`,
        'DA:1,1',
        'end_of_record',
      ].join('\n'),
      root
    );

    expect(map.get(coverageKey(path.join(root, 'src', 'a.ts')))).toBeCloseTo(50);
    expect(map.get(coverageKey(path.join(root, 'src', 'b.ts')))).toBeCloseTo(100);
  });

  it('handles CRLF line endings', () => {
    const map = parseLcov('SF:src/a.ts\r\nDA:1,1\r\nDA:2,1\r\nend_of_record\r\n', root);
    expect(map.get(coverageKey(path.join(root, 'src', 'a.ts')))).toBeCloseTo(100);
  });
});

describe('parseCobertura', () => {
  it('resolves relative filenames, decodes entities and reads line-rate', () => {
    const xml = `<coverage><packages><package><classes>
      <class filename="src/a &amp; b.ts" line-rate="0.75"></class>
    </classes></package></packages></coverage>`;
    const map = parseCobertura(xml, root);
    expect(map.get(coverageKey(path.join(root, 'src', 'a & b.ts')))).toBeCloseTo(75);
  });

  it('falls back to lines-covered / lines-valid when line-rate is absent', () => {
    const xml = `<class filename="src/c.ts" lines-covered="3" lines-valid="4"></class>`;
    const map = parseCobertura(xml, root);
    expect(map.get(coverageKey(path.join(root, 'src', 'c.ts')))).toBeCloseTo(75);
  });
});

describe('resolveCoveragePath', () => {
  it('normalizes absolute and relative paths to the same key', () => {
    expect(resolveCoveragePath('src/a.ts', root)).toBe(
      coverageKey(path.join(root, 'src', 'a.ts'))
    );
  });
});
