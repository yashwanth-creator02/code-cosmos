import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { workspace } from 'vscode';
import { readCoverageMap } from '../../src/extension';
import { coverageKey } from '../../src/core/coverage';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cosmos-cov-'));
const rootA = path.join(tempRoot, 'a');
const rootB = path.join(tempRoot, 'b');

beforeAll(() => {
  fs.mkdirSync(path.join(rootA, 'coverage'), { recursive: true });
  fs.mkdirSync(path.join(rootB, 'coverage'), { recursive: true });
  fs.writeFileSync(
    path.join(rootA, 'coverage', 'lcov.info'),
    'SF:src/a.ts\nDA:1,1\nend_of_record\n'
  );
  fs.writeFileSync(
    path.join(rootB, 'coverage', 'lcov.info'),
    'SF:src/b.ts\nDA:1,0\nend_of_record\n'
  );

  (workspace as unknown as { fs: Record<string, unknown> }).fs.readFile = async (uri: {
    fsPath: string;
  }) => fs.promises.readFile(uri.fsPath);
});

afterAll(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe('readCoverageMap', () => {
  it('reads every workspace folder independent of earlier hits and normalizes relative paths', async () => {
    const folders = [
      { uri: { fsPath: rootA }, name: 'a' },
      { uri: { fsPath: rootB }, name: 'b' },
    ];
    const map = await readCoverageMap(folders as never);

    expect(map.get(coverageKey(path.join(rootA, 'src', 'a.ts')))).toBeCloseTo(100);
    expect(map.get(coverageKey(path.join(rootB, 'src', 'b.ts')))).toBeCloseTo(0);
  });
});
