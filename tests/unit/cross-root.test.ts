import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { workspace } from 'vscode';
import { resolveCrossRootDependencies } from '../../src/core/dependencyParser';
import { CosmosData } from '../../src/types';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cosmos-cross-'));
const rootA = path.join(tempRoot, 'a');
const rootB = path.join(tempRoot, 'b');
const indexA = path.join(rootA, 'src', 'index.ts');
const localA = path.join(rootA, 'src', 'local.ts');
const utilsB = path.join(rootB, 'src', 'utils.ts');

const reads: string[] = [];

beforeAll(() => {
  fs.mkdirSync(path.join(rootA, 'src'), { recursive: true });
  fs.mkdirSync(path.join(rootB, 'src'), { recursive: true });
  fs.writeFileSync(
    indexA,
    "import { x } from '../../b/src/utils';\nimport { y } from './local';\n"
  );
  fs.writeFileSync(localA, 'export const y = 1;\n');
  fs.writeFileSync(utilsB, 'export const x = 1;\n');

  (workspace as unknown as { fs: Record<string, unknown> }).fs.readFile = async (uri: {
    fsPath: string;
  }) => {
    reads.push(uri.fsPath);
    return fs.promises.readFile(uri.fsPath);
  };
});

afterAll(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

function makeData(): CosmosData {
  const file = (id: string, filePath: string) => ({
    id,
    name: path.basename(filePath),
    path: filePath,
    relativePath: id.slice(id.indexOf(':') + 1),
    extension: path.extname(filePath).slice(1),
    size: 0,
    lines: 0,
    folderId: '.',
    parentId: null,
    lastModified: 0,
    type: 'code',
  });

  return {
    files: {
      'a:src/index.ts': file('a:src/index.ts', indexA),
      'a:src/local.ts': file('a:src/local.ts', localA),
      'b:src/utils.ts': file('b:src/utils.ts', utilsB),
    } as never,
    folders: {},
    dependencies: [],
    rootFolderId: '.',
    workspaceRoots: { a: rootA, b: rootB },
    starTree: null,
    gitData: null,
  };
}

describe('resolveCrossRootDependencies', () => {
  it('finds cross-root imports and ignores same-root imports', async () => {
    const deps = await resolveCrossRootDependencies(makeData(), { a: rootA, b: rootB });
    expect(deps).toHaveLength(1);
    expect(deps[0].sourceId).toBe('a:src/index.ts');
    expect(deps[0].targetId).toBe('b:src/utils.ts');
  });

  it('reuses in-memory parse results on a repeated run', async () => {
    const data = makeData();
    await resolveCrossRootDependencies(data, { a: rootA, b: rootB });
    const indexReadsAfterFirst = reads.filter((p) => p === indexA).length;
    expect(indexReadsAfterFirst).toBe(1);

    await resolveCrossRootDependencies(data, { a: rootA, b: rootB });
    expect(reads.filter((p) => p === indexA).length).toBe(indexReadsAfterFirst);
  });

  it('skips files whose ID has no matching workspace root', async () => {
    const data = makeData();
    (data.files as Record<string, unknown>)['unknown:src/orphan.ts'] = {
      id: 'unknown:src/orphan.ts',
      name: 'orphan.ts',
      path: indexA,
      relativePath: 'src/orphan.ts',
      extension: 'ts',
      size: 0,
      lines: 0,
      folderId: '.',
      parentId: null,
      lastModified: 0,
      type: 'code',
    };
    const deps = await resolveCrossRootDependencies(data, { a: rootA, b: rootB });
    expect(deps.every((d) => d.sourceId !== 'unknown:src/orphan.ts')).toBe(true);
  });
});
