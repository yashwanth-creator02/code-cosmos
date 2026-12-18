# Architecture

## Boundary

| Layer | Location | Runtime | Access |
| --- | --- | --- | --- |
| Extension host | `src/` | Node.js (VS Code extension host) | File system, Git CLI, VS Code API |
| Webview | `webview/` | Sandboxed browser (iframes) | No Node, no `vscode`; all data via `postMessage` |

All messages between the two are typed in `src/types/index.ts` (`ExtensionMessage` / `WebviewMessage`).

## Extension host flow

1. `src/extension.ts` registers the activity-bar view, commands and file watcher.
   - `buildAllWorkspaces()` builds one `CosmosData` per workspace folder (file tree + dependencies + git data, from `.cosmos.cache` when the fingerprint matches), then merges multi-root results with a `folder:` ID prefix and a per-galaxy offset.
   - File watcher ignores `.cosmos`, `.cosmos.cache`, and VS Code internals to avoid rebuild loops.
2. `src/core/fileTree.ts` walks each workspace (respecting `.cosmosignore` and `.gitignore`, symlink-loop safe via `fs.realpath`) and assembles folders/files/star tree.
3. `src/core/dependencyParser.ts` resolves project settings (`tsconfig`/`jsconfig` paths with multi-target arrays, `package.json`, Vite aliases, `go.mod` module, `baseUrl`), selects a parser per extension, and delegates parsing. Results are cached per file in memory (`src/core/parseCache.ts`) keyed by path + stat + settings signature; the cache clears when the file set or settings change. Multi-root cross-root resolution uses its own in-memory parse cache keyed by the combined file set and every root's settings.
4. `src/core/parsers/*.ts` — one parser per language family. JS/TS uses the TypeScript compiler AST (`javascript.ts`); Vue/Svelte extract `<script>` blocks and template components; the regex parsers run on `stripComments(...)` output (`sanitize.ts`) so comments/strings do not produce false dependencies.
5. `src/core/gitReader.ts` loads the git log, diffs with bounded concurrency, and reuses history when HEAD is unchanged.
6. `src/core/cosmosCache.ts` persists the whole build (`data` + file manifest + git HEAD) in `.cosmos.cache`; version mismatches/project mismatches are cache misses.
7. `src/panel/CosmosPanel.ts` posts build/data/settings/progress messages to the webview.

## Webview flow

1. `webview/universe/main.ts` receives data via `postMessage`, instantiates `Universe`, and feeds it through `applyData()`.
2. `webview/universe/Universe.ts` owns the full 3D scene: planets (one mesh per file), stars, rings, dependency lines, beacon chip,
   bookmark bar, HUD, minimap, and all keyboard shortcuts.
3. `webview/universe/pathfinding.ts` — BFS pathfinding over the dependency graph; used by the path trace between any two selected planets.
4. `webview/universe/rings.ts` — ring overlay manager (uncommitted changes, selection highlights, compression rings, path traces).

## Key design decisions

- **Path trace**: any two selected planets can be connected. BFS runs on a directed adjacency list (imports flow source → target).
  If no path exists, the closest common ancestor is found and two paths are drawn (gold source→CCA, orange CCA→target).
- **Circular dependencies**: DFS with recursion-stack detection on the direct-dependency graph. Each unique edge in a cycle
  is emitted once (deduped by unordered pair key), reported to the logger, and tagged `DependencyLayer.CIRCULAR`
  for the red pulsing lines in the 3D scene.
- **Layer 3 (shared dependent / shared dependency)**: two passes over the direct graph. For every pair of files that
  share a common dependent (A → C, B → C) a `LAYER3_SHARED_DEPENDENT` link is added; for every pair that share a
  common dependency (A → C, A → D) a `LAYER3_SHARED_DEPENDENCY` link is added. Capped at 500 each to bound visual clutter.
- **Coverage**: LCOV/Cobertura reports (`src/core/coverage.ts`) are parsed in the extension host and attached to each `FileNode.coverage` (0-100). Report paths are resolved against the workspace root and normalized to absolute keys, so relative `SF:` / `filename` entries match `CosmosFile.path`. Each workspace folder in a multi-root workspace is searched independently. The webview tints planets green-to-red and shows the percentage in tooltips when `showCoverage` is enabled; coverage tint takes precedence over git heatmap tint when both are enabled.
- **Performance mode**: reduces geometry quality (6 vs 16 orbit segments, 400 vs 3000 background stars, no fog, no labels) for smoother FPS.
- **Tactical HUD** (V key): live camera position, controls target with distance, and file/selection counts.
- **eqeqeq rule**: all null/undefined checks use `=== undefined` / `!== undefined` to satisfy ESLint eqeqeq.

## Build & packaging

- Extension host: `esbuild.extension.mjs` bundles `src/extension.ts` into `out/extension.js` (CJS, `vscode` external, minified outside watch). `typescript` is bundled as the AST parser, so the bundle is ~3.5 MB (budget: 4 MB).
- Webview: `vite.config.mjs` bundles `webview/main.ts` into `out/webview/main.js` (IIFE, three.js included, ~625 kB).
- `.vscodeignore` keeps source, tests, docs, scripts and maps out of the VSIX; `scripts/check-package.mjs` enforces this.

## Verification

CI (`.github/workflows/ci.yml`): `typecheck` (src, tests, and webview via `tsconfig.json`, `tsconfig.tests.json`, `tsconfig.webview.json`) → `lint` (src + webview) → `test:unit` (Vitest, `vscode` stubbed) → `compile` → `build:webview` → `check:size` → `check:package`.
