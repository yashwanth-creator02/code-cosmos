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
3. `src/core/dependencyParser.ts` resolves project settings (`tsconfig`/`jsconfig` paths with multi-target arrays, `package.json`, Vite aliases, `go.mod` module, `baseUrl`), selects a parser per extension, and delegates parsing. Results are cached per file in memory (`src/core/parseCache.ts`) keyed by path + stat + settings signature; the cache clears when the file set or settings change.
4. `src/core/parsers/*.ts` — one parser per language family. JS/TS uses the TypeScript compiler AST (`javascript.ts`); Vue/Svelte extract `<script>` blocks and template components; the regex parsers run on `stripComments(...)` output (`sanitize.ts`) so comments/strings do not produce false dependencies.
5. `src/core/gitReader.ts` loads the git log, diffs with bounded concurrency, and reuses history when HEAD is unchanged.
6. `src/core/cosmosCache.ts` persists the whole build (`data` + file manifest + git HEAD) in `.cosmos.cache`; version mismatches/project mismatches are cache misses.
7. `src/panel/CosmosPanel.ts` posts build/data/settings/progress messages to the webview.

## Build & packaging

- Extension host: `esbuild.extension.mjs` bundles `src/extension.ts` into `out/extension.js` (CJS, `vscode` external, minified outside watch). `typescript` is bundled as the AST parser, so the bundle is ~3.5 MB (budget: 4 MB).
- Webview: `vite.config.mjs` bundles `webview/main.ts` into `out/webview/main.js` (IIFE, three.js included, ~625 kB).
- `.vscodeignore` keeps source, tests, docs, scripts and maps out of the VSIX; `scripts/check-package.mjs` enforces this.

## Verification

CI (`.github/workflows/ci.yml`): `typecheck` → `lint` (src + webview) → `test:unit` (Vitest, `vscode` stubbed) → `compile` → `build:webview` → `check:size` → `check:package`.
