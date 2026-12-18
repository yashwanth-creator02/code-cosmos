# File Inventory

Tracked files (excluding generated `out/`, assets and lockfile). Keep this current when files are added, renamed, moved or deleted.

## Root

| File | Purpose |
| --- | --- |
| `package.json` | Extension manifest, scripts, dependencies |
| `esbuild.extension.mjs` | Extension-host bundle (esbuild) |
| `vite.config.mjs` | Webview bundle (Vite) |
| `vitest.config.mjs` | Unit-test runner config (`tests/unit/`) |
| `tsconfig.json` | TypeScript config (extension host) |
| `tsconfig.tests.json` | TypeScript config for tests (bundler resolution) |
| `tsconfig.webview.json` | TypeScript config for the webview (DOM libs, bundler resolution) |
| `eslint.config.mjs`, `.eslintrc.json`, `.prettierrc` | Lint/format config |
| `.vscodeignore` | VSIX exclusions |
| `.cosmosignore` | Repository's own visualization exclusions |
| `AGENTS.md` | Agent project rules and commands |
| `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE` | Docs |

## `src/`

| File | Purpose |
| --- | --- |
| `extension.ts` | Activation, commands, watcher, multi-root merge |
| `panel/CosmosPanel.ts` | WebviewViewProvider, message bridge to webview |
| `types/index.ts` | Shared types + message protocol |
| `utils/logger.ts` | Dev-only logger |
| `core/fileTree.ts` | Workspace walk, exclusions, star tree assembly |
| `core/dependencyParser.ts` | Settings loading, parser dispatch, dependency orchestration |
| `core/parseCache.ts` | In-memory per-file parse cache |
| `core/coverage.ts` | LCOV/Cobertura parsing and path normalization |
| `core/cosmosCache.ts` | `.cosmos.cache` read/write/fingerprint |
| `core/cosmosFile.ts` | `.cosmos` settings file |
| `core/exclusionManager.ts` | `.cosmosignore` / `.gitignore` handling |
| `core/gitReader.ts` | Git history, churn, nested repo detection |
| `core/progress.ts` | Progress callback type |
| `core/parsers/index.ts` | Parser registry and re-exports |
| `core/parsers/types.ts` | `LanguageParser` / `ParserContext` / `ParserSettings` |
| `core/parsers/utils.ts` | `resolveImport`, candidate resolution, extensions |
| `core/parsers/sanitize.ts` | Comment/string blanking per language |
| `core/parsers/javascript.ts` | JS/TS/JSX/TSX AST parser (TS compiler API) |
| `core/parsers/vue.ts`, `svelte.ts` | SFC script/template parsing |
| `core/parsers/python.ts`, `go.ts`, `rust.ts`, `java.ts`, `cpp.ts`, `php.ts`, `ruby.ts`, `swift.ts`, `html.ts`, `css.ts` | Language-specific parsers |
| `test/extension.test.ts` | VS Code integration test template |

## `webview/`

| File | Purpose |
| --- | --- |
| `main.ts` | Webview boot + message handler |
| `index.html`, `style.css` | Shell and styles (design tokens) |
| `bridge/messageBridge.ts` | `acquireVsCodeApi` wrapper |
| `universe/Universe.ts` | Three.js scene, focus/selection/camera/rings/UI |
| `universe/pathfinding.ts` | BFS dependency pathfinding and common-ancestor search |
| `universe/rings.ts` | Ring overlay manager (selection, uncommitted, traces) |
| `universe/DependencyLine.ts` | Quadratic Bézier dependency curves |
| `universe/Star.ts`, `Planet.ts` | Star/planet meshes and color map |

## `tests/`

| File | Purpose |
| --- | --- |
| `vscode-stub.ts` | Minimal `vscode` module stub for Vitest |
| `unit/gitignore.test.ts` | `appendGitIgnoreEntries` |
| `unit/git-repository.test.ts` | `findGitRepository` |
| `unit/javascript-parser.test.ts` | AST JS/TS parser |
| `unit/resolution.test.ts` | `resolveImport` / candidate resolution |
| `unit/config-parsing.test.ts` | JSONC config, alias + go.mod extraction |
| `unit/sanitize.test.ts` | `stripComments` |
| `unit/parsers-false-positive.test.ts` | Comment/string false-positive guards per parser |
| `unit/parse-cache.test.ts` | Per-file parse cache invalidation |
| `unit/coverage.test.ts` | LCOV/Cobertura parsing and path keys |
| `unit/coverage-reader.test.ts` | Multi-root coverage report reading |
| `unit/cache-reuse.test.ts` | `selectReusableFileDeps` cache reuse rules |
| `unit/cross-root.test.ts` | Multi-root cross-root dependency resolution and parse cache |

## `scripts/`

| File | Purpose |
| --- | --- |
| `check-bundle-size.mjs` | Bundle size budgets (extension 4 MB, webview 2 MB) |
| `check-package.mjs` | Verifies VSIX contents via `vsce ls` |

## `docs/`

| File | Purpose |
| --- | --- |
| `ARCHITECTURE.md` | Host/webview boundary, data flow, build |
| `IMPROVEMENT_PLAN.md` | Prioritized improvement plan and baselines |
| `FILE_INVENTORY.md` | This file |

## `.github/`

| File | Purpose |
| --- | --- |
| `workflows/ci.yml` | CI verification pipeline |
| `ISSUE_TEMPLATE/*`, `PULL_REQUEST_TEMPLATE.md` | Contribution templates |
