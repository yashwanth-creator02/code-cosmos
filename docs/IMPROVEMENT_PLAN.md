# Code Cosmos — Comprehensive Improvement Plan

Status: draft · Baseline: `v0.3.3` (`dbf84e7` on `main`)

## Goals

1. **Trust**: dependency lines are accurate across supported languages and edge cases.
2. **Speed**: large repositories load and re-load predictably; extension and webview stay small.
3. **Maintainability**: `Universe.ts` (~3,900 lines) becomes navigable; tests guard regressions.
4. **Release safety**: CI catches type, lint, test, and packaging regressions before publish.
5. **Product depth**: finish the README roadmap without adding speculative surface area.

Success measures (measured before and after):

| Metric | Baseline (v0.3.3) |
| --- | --- |
| Unit tests | 15 (3 files) |
| CI workflows | 0 |
| `out/extension.js` | 9.64 MB (TypeScript compiler bundled) |
| `Universe.ts` | 3,876 lines / 1 file |
| Full graph re-parse on 1-file change | Yes (fingerprint mismatch → full rebuild) |
| `npm run lint` scope | `src/` only (webview has 8 warnings) |

---

## Workstream 1 — Verification & release safety (P0)

**Goal:** every push runs the same checks as `vscode:prepublish`, and regressions fail fast.

1. **Add GitHub Actions CI** (`.github/workflows/ci.yml`):
   - `npm ci` → `npm run typecheck` → `npm run lint` → `npm run test:unit` → `npm run compile` → `npm run build:webview`.
   - Fail if `out/extension.js` exceeds an agreed size budget (start at 12 MB, tighten after WS3).
   - Optional manual `workflow_dispatch` publish job using `VSCE_PAT` secret; tag-gated.
2. **Expanded unit tests** (`tests/unit/`, Vitest):
   - `parsers/utils.ts` resolution matrix: aliases, `baseUrl`, root-relative, extension stripping, query/hash, barrel `index.*`.
   - Each remaining regex parser (`python`, `go`, `rust`, `java`, `cpp`, `ruby`, `php`, `swift`, `html`, `css`): one positive and one string/comment false-positive test.
   - `dependencyParser.ts`: config alias extraction (`tsconfig`/`jsconfig` paths, comments in JSON), parser selection by extension.
   - `cosmosCache.ts` / `gitReader.ts`: fingerprint matching, HEAD-reuse rules, nested repo selection (pure helpers extracted where needed).
3. **Lint the webview too**: add `webview/**/*.ts` to ESLint config and `npm run lint`, clear the 8 pre-existing curly-brace warnings.
4. **Package smoke check**: a script that verifies the generated VSIX contains `out/extension.js`, `out/webview/main.js`, no `src/`, no `tests/`, no sourcemaps.

**Acceptance:** CI green on `main`; every new pure helper has at least one test; lint covers `src` + `webview` with 0 errors.

---

## Workstream 2 — Parser correctness (P1)

**Goal:** eliminate false positives outside JS/TS and improve real-world resolution.

1. **Shared sanitizer for regex parsers**: strip comments and string literals before regex matching (or use lightweight tokenizers where available) so `python`, `go`, `rust`, `java`, `cpp`, `ruby`, `php`, `swift`, `css`, and `html` stop matching import-like text in strings/comments. Vue/Svelte template scans already use the AST-backed JS parser for scripts; extend sanitization to their template/tag regexes and dedupe script blocks (multiple `<script>` tags currently only the first is read).
2. **Resolution improvements**:
   - Cross-workspace-folder dependency resolution for monorepos (currently each root is isolated).
   - Python package resolution (`__init__.py`, relative dot imports, `src/` layouts).
   - Go module path resolution via `go.mod`.
   - HTML `<script type="module">`/link href resolution and `srcset`.
   - TS/JS path aliases: multiple `paths` targets (currently only first target), `extends` in `tsconfig`.
3. **Incremental per-file parse cache**: extend `.cosmos.cache` to store per-file dependency results keyed by content hash + parser settings hash, so a 1-file edit re-parses one file instead of the whole graph. (The cache header already lists this as intended future work.)

**Acceptance:** false-positive tests pass for every parser; cache test proves single-file edit re-parses only that file; monorepo fixture resolves cross-root imports.

---

## Workstream 3 — Performance & architecture (P1)

**Goal:** shrink the shipped bundle, make the renderer maintainable, keep frame-time allocations near zero.

1. **Extension bundle size (9.64 MB)**: stop bundling the full TypeScript compiler. Options in order:
   - Move `typescript` to `dependencies` and mark it external? (Not reliable in VS Code host — verify before adopting.)
   - Load the compiler lazily only when a TS/JS file is parsed (dynamic `import`), or replace with a small lexical scanner for import statements (no full compiler). Pick based on benchmark: startup bytes and parse time on a 1,000-file repo.
   - Add a size check to CI from WS1.
2. **Split `Universe.ts`** into focused modules without behavior change:
   - `SceneBuilder` (build/rebuild, instancing, planet/star placement)
   - `FocusController` (focus mode / star focus / exit)
   - `SelectionController` (multi-select, path trace, selection highlights)
   - `CameraController` (orbit, fly-to, pilot mode, bookmarks)
   - `UiPanels` (settings, minimap, help, export, filter bar)
   - `RingManager` (uncommitted/compression/selection rings)
   - Keep the public methods used by `webview/main.ts` stable (`build`, `applySettings`, `applyNavigation`, `focusOnFile`).
   - Split tests: pure helpers (math, BFS path trace, filtering) move to `webview/universe/*.test.ts` runnable in Vitest.
3. **Webview performance**:
   - Chunk-size warning: configure Vite manual chunks or raise limit with justification.
   - Audit remaining per-frame allocations (raycasting throttle, label projection, minimap draw) with the same scratch-vector pattern used in `DependencyLine`.
   - Throttle label/sprite updates and pause rendering when the panel is hidden.

**Acceptance:** extension bundle < 2 MB (or documented decision), `Universe.ts` split into modules each < 600 lines with unchanged public API, webview build has no chunk warning, frame profiler shows no per-frame allocations in the line/star path.

---

## Workstream 4 — UX & roadmap (P2)

**Goal:** deliver the visible features listed in README's Roadmap, in this order:

1. **Test coverage visualisation** — read coverage summary (e.g. `lcov.info`/`coverage-final.json`), tint planets by coverage; toggle in settings.
2. **Tactical HUD panel** — selected file stats: LOC, direct in/out degree, churn, coverage.
3. **Photon particle streams** on dependency lines — GPU-friendly instanced points along the existing quadratic Bézier; respect Performance Mode.
4. **Genesis animation on first load** — planets/stars scale in from the central star; skip under reduced motion.
5. **Drag-to-migrate files between folders** — largest item; gate behind explicit confirmation and filesystem safety checks (no overwrites, undo via VS Code refactor when available).
6. **Accessibility pass**: keyboard focus for the webview UI, visible focus states, `prefers-reduced-motion` handling, ARIA labels on HUD/panels.

**Acceptance:** each feature has a settings toggle where visual, works in Performance Mode, and is documented in README; accessibility audit (keyboard-only smoke + contrast) passes.

---

## Workstream 5 — Repo & docs hygiene (P0, ongoing)

1. Add `docs/ARCHITECTURE.md` (extension host ↔ webview boundary, data flow, parser registry) and `docs/FILE_INVENTORY.md` kept current with tracked files.
2. Update `CONTRIBUTING.md` structure diagram and parser template to match actual abstracts (`class ... implements LanguageParser`, `extensions` without dots, `normalizedFileIds: Record<string, string>`).
3. Remove stale references to dead code; keep `.vscodeignore` verified by the package smoke check.
4. Release checklist in `CONTRIBUTING.md`: version bump, CHANGELOG, tag `vX.Y.Z`, `vsce package`, publish, delete old local `.vsix` (already gitignored).
5. Delete merged branch `fix/audit-findings` (local + remote) and old `code-cosmos-0.3.{0,2}.vsix` artifacts in the working copy.

**Acceptance:** docs match code; release steps reproducible by a contributor; no merged branches left around.

---

## Sequencing

| Milestone | Contents | Exit criterion |
| --- | --- | --- |
| M0 — Foundations | WS1 (CI, tests, lint webview, package smoke) | CI green; ≥50 unit tests |
| M1 — Correctness | WS2 items 1–2, then incremental cache (3) | False positives eliminated; incremental cache shipped |
| M2 — Architecture | WS3 (bundle size, Universe split, perf) | Bundle budget met; modules split; profiler clean |
| M3 — Product | WS4 features in listed order | Roadmap items shipped with toggles + docs |
| Ongoing | WS5 | Docs and release process current |

Dependencies: WS1 CI should land before any WS2/WS3 refactor (guards it). WS3 bundle-size decision informs whether lazy parser loading is needed before WS2 resolves aliases.

## Risks

- **TypeScript compiler removal (WS3)** could regress JS/TS AST accuracy; mitigate by keeping the current parser behind a flag until the replacement passes the existing `javascript-parser.test.ts` suite on a real repo benchmark.
- **Incremental cache (WS2)** must invalidate on parser-settings changes (aliases/baseUrl) and file renames, not just content hash; include settings hash in the cache key and test rename/delete paths.
- **Universe split (WS3)** is a pure refactor with no automated renderer tests; do it module-by-module with the public surface unchanged and manual `F5` smoke per module.
- **Drag-to-migrate (WS4)** writes user files; it needs explicit confirmation, undo support, and should not land until filesystem tests and VS Code `WorkspaceEdit` integration are in place.
