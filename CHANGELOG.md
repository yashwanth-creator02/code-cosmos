# Change Log

All notable changes to **Code Cosmos** are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [Unreleased]

---

## [0.4.0] — 2026-12-18

### Added

- Test coverage overlay: reads LCOV and Cobertura reports, tints planets green-to-red and shows coverage in tooltips; toggle in Settings and the Overlays panel
- Tactical HUD (`V`): live camera position, controls target with distance, and file/selection counts
- Multi-root cross-root dependency resolution: imports between workspace folders are now resolved and drawn
- CI workflow (`.github/workflows/ci.yml`) running typecheck, lint, unit tests, build, bundle-size and package-content checks
- `npm run check:size` and `npm run check:package` scripts with size budgets and VSIX contents verification
- Unit test suite covering import resolution, JSONC/alias/go.mod config parsing, comment sanitization, per-parser false positives, parse caches, coverage parsing, cross-root resolution and cache reuse (71 tests)
- `docs/ARCHITECTURE.md`, `docs/FILE_INVENTORY.md` and `docs/IMPROVEMENT_PLAN.md`

### Fixed

- Webview and tests are now type-checked (`tsconfig.webview.json`, `tsconfig.tests.json`); fixed `centralCore` hover and `planet.coverage` type errors
- Coverage overlay tints planets using `planet.file.coverage` (was reading a nonexistent `planet.coverage` field)
- Tactical HUD `V` shortcut is bound once (previously toggled twice and never opened); HUD element lookups are cached instead of per-frame
- Coverage reports: relative LCOV/Cobertura paths resolve against the workspace root, each workspace folder is searched independently, Cobertura `lines-covered`/`lines-valid` is a fallback, and files are read through `vscode.workspace.fs`
- Diamond `extends` config graphs load shared bases through every branch
- Multi-root cross-root resolution skips files without a matching root prefix and reuses in-memory parse results across repeated runs
- PHP 8 `#[...]` attributes are preserved when sanitizing PHP comments
- Old persisted settings are merged with `DEFAULT_SETTINGS` when loaded from `globalState`
- Regex-based parsers (Python, Go, Rust, Java, C/C++, PHP, Ruby, Swift, HTML, CSS) now scan comment- and string-sanitized source, so import-like text in comments or docstrings no longer creates dependencies
- Vue and Svelte parse all `<script>` blocks and ignore commented template components
- Relative PHP/Ruby/Go/C++ imports containing `./` now resolve correctly
- Python package imports resolve through `__init__.py`
- TypeScript `paths` aliases with multiple targets are all tried, not only the first

### Changed

- Go imports are resolved against the module declared in `go.mod`, including block imports
- Unchanged files reuse per-file parse results in memory (cleared when the file set or parser settings change); cross-root parses are cached separately
- Resolution settings are loaded once per workspace build instead of twice
- Extension bundle is minified outside watch mode (9.64 MB → 3.47 MB) with a 4 MB CI budget
- Webview chunk-size warning limit raised to 700 kB to reflect the bundled three.js
- ESLint now covers `webview/` as well as `src/`
- Webview pathfinding and ring overlays extracted into `pathfinding.ts` and `rings.ts`

---

## [0.3.3] — 2026-12-17

### Fixed

- Multi-root workspaces render every workspace folder as its own galaxy instead of only the first
- `.cosmos.cache` is added to `.gitignore` even when `.cosmos` is already ignored
- Exiting focus mode restores the layer filter state; file-focus and star-focus visuals share one implementation
- Symlink loops are detected with `fs.realpath` in both the file walker and cache fingerprinting
- JavaScript/TypeScript dependency extraction now uses the TypeScript compiler AST, so import-like text inside strings or comments no longer produces false dependencies (also applies to Vue/Svelte `<script>` blocks)

### Changed

- Cached git history is reused when git HEAD is unchanged; `diffBetween` calls run concurrently
- The cache fingerprint is walked once per load instead of twice
- `.cosmos` and `.cosmos.cache` are excluded from the file watcher, so saving settings no longer triggers a rebuild
- Removed dead `spatialOverrides` setting and unused helpers; rounded-rectangle labels replace pill labels
- Planet rings are disposed on rebuild instead of leaking geometries/materials

### Added

- Vitest unit test suite (`npm run test:unit`) covering `.gitignore` handling, git repository discovery, and the JS/TS AST parser

---

## [0.3.1] – 2026-06-16

### Fixed

**`Cannot find module 'p-limit'` crash on activation**

- The published 0.3.0 build compiled the extension host with plain `tsc`, which transpiles syntax but never bundles `node_modules` imports
- `.vscodeignore` correctly excludes `node_modules/**` from the package (required to stay under the Marketplace size limit), but this meant `require('p-limit')` and `require('minimatch')` had nothing to resolve against once installed from the Marketplace — the extension failed to activate entirely
- Added `esbuild.extension.mjs` — bundles `src/extension.ts` and everything it imports (including `p-limit` and `minimatch`) into a single `out/extension.js`, with `vscode` kept external since VS Code injects that module itself at runtime
- `compile` script now runs the esbuild bundler instead of raw `tsc`
- Added a separate `typecheck` script (`tsc --noEmit`) so type errors are still caught even though `tsc` no longer produces the runtime output — wired into `vscode:prepublish` and `pretest` so this class of bug can't ship silently again

### Changed

**Build output cleaned before every compile**

- `npm run compile` now runs `rimraf out` before bundling, removing stale per-module `.js` files left over from earlier `tsc`-based builds
- Added `clean` script (`rimraf out`) and `rimraf` as a dev dependency
- `watch` deliberately does NOT run `clean` first — wiping `out/` on every save would break iterative development
- Result: the packaged `.vsix` now contains only `out/extension.js` + sourcemap and `out/webview/main.js` + sourcemap, instead of also including redundant individually-compiled files under `out/core/`, `out/panel/`, `out/types/`, `out/utils/`

---

## [0.3.0] — 2026-06-12

### Added

**`.cosmos.cache` — expensive-data cache**

- New per-workspace `.cosmos.cache` file caches the full dependency graph, git churn scores, and spatial layout
- On load, a lightweight fingerprint (file manifest of size+mtime, plus current git HEAD via the VS Code git API) is computed and compared against the cache
- If the fingerprint matches, AST parsing and git log (the two genuinely expensive operations — git log alone can issue up to 500 diffBetween calls) are skipped entirely and cached data is returned directly
- If the fingerprint differs, a full rebuild runs and writes a fresh cache
- Manual refresh (`code-cosmos.refreshCosmos`) always bypasses the cache — explicit user intent means fresh data regardless of fingerprint
- `.cosmos.cache` is automatically added to `.gitignore` alongside `.cosmos`

### Fixed

**Camera bookmarks now persist correctly**

- Previously stored only in `localStorage` and never reached `.cosmos` — bookmarks didn't survive across machines or appear in the `.cosmos` file
- New `SAVE_NAVIGATION` / `APPLY_NAVIGATION` message pair round-trips bookmarks through the per-project `.cosmos` file (`navigation.namedSlots`)
- Bookmarks load from `.cosmos` on cosmos open and save immediately when added or removed

**`.cosmos` and `.cosmos.cache` excluded from the cosmos itself**

- These files were not in the exclusion list — they would appear as "planets" in the visualization, and writing `.cosmos.cache` would change its own size/mtime, causing the fingerprint check to always report "changed" (a self-invalidating cache loop)
- Added to `SMART_DEFAULTS` in the exclusion manager

---

## [0.2.0] — 2026-06-11

### Added

**Visual encoding**

- Planet size now encodes file weight — larger files render as larger planets using logarithmic scale (0.5× to 3.0×)
- Cyan compression ring on files above 100 KB indicating the planet is rendered smaller than its true size
- Subtle thermal tint always active — recently touched files glow brighter, ancient files dim slightly, even without git data
- Size-based brightness fallback when git is unavailable

**Dependency lines**

- Quadratic Bézier curves replace straight lines — lines now route through shared parent stars reducing visual hairball
- Bézier control points update live during orbital animation

**Navigation**

- Camera bookmarks — save up to 5 named views, recall with Ctrl+1–5 or click, cinematic cubic-ease flight
- Inline bookmark name dialog (VS Code WebView blocks window.prompt — replaced with native DOM input)
- Beacon chip — passive floating indicator when the active editor file is off-screen, click to fly to it
- Path trace — shift-click two planets to find the shortest BFS dependency path between them
- Closest Common Ancestor shown in gold when no direct path exists

**Multi-select**

- Shift-click to accumulate planet selection with gold highlight rings
- Selection panel shows selected files and path trace breadcrumb
- Selection persistent until Escape or Clear button

**UI & UX**

- Onboarding overlay on first launch — 4 concept cards, key shortcuts, recallable with ?
- Repo name and branch always visible in top-left header
- Right-click context menu on planets — Open File, Copy Path, Show Dependencies, Fly To, Add to Selection
- Stale indicator pill appears when files change without requiring a full rebuild
- Unified Escape key handler — closes panels in priority order

**Extension architecture**

- Moved from editor tab (ViewColumn.Beside) to Activity Bar sidebar (WebviewViewProvider)
- SVG icon for Activity Bar — renders cleanly at small sizes with VS Code theme colours
- ResizeObserver replaces window resize listener — fixes blank canvas on panel resize
- Smart rebuild: 5s debounce, skips rebuild when panel hidden, rebuilds on panel reveal

### Fixed

- Git data now merged from all workspace roots (was silently missing for non-primary roots)
- Settings key S remapped to G — no longer conflicts with spacecraft backward movement
- window.prompt replaced with inline DOM dialog throughout (blocked by VS Code WebView sandbox)
- Spacecraft mode only registers movement keys when active — prevents phantom movement

### Changed

- Keyboard shortcut for settings: **S → G** (Gear)
- Spacecraft mode toggle: **F** (unchanged, but now correctly isolated from other key bindings)

---

## [0.1.0] — 2026-06-07

### Added

**Core visualization**

- Interactive 3D universe rendering powered by Three.js inside a VS Code Webview
- Folders rendered as stars with stellar-classification colours (O/B blue-white → K/M warm orange-red) based on child count
- Files rendered as planets orbiting their parent star using golden-angle spherical distribution and 3D orbital inclinations
- Central sun with multi-layer breathing emissive pulse and slow axial rotation
- Star glow halos — transparent overlay sphere around each folder star
- Background starfield of 3 000 colour-varied points distributed across a hemisphere

**Dependency visualization**

- 5 dependency layers: direct imports, transitive (depth-2), circular dependencies, shared dependents, shared dependencies
- 16-language dependency parser: TypeScript, JavaScript, JSX/TSX, HTML, CSS/SCSS, Python, Java, Rust, Go, C++, Ruby, PHP, Swift, Kotlin, Vue, Svelte
- Circular dependency lines pulse red as a visual warning
- Per-layer toggle controls in the filter panel

**Git integration**

- Active branch name displayed in the HUD
- File churn heatmap — planet colour shifts toward orange-red for frequently changed files
- Recency scoring — recently modified files glow brighter
- Uncommitted change rings — animated rings around modified/staged planets

**Navigation & controls**

- Spacecraft navigation mode — WASD + QE flight through the universe
- Minimap — 2D canvas overhead view with camera crosshair, click-to-navigate, `M` key toggle
- Search with fly-to animation — camera smoothly travels to the matching planet
- Proximity labels — file/folder names fade in as the camera approaches
- Focus mode — dim everything except a selected file or folder and its connections
- Named camera bookmarks — save and recall up to 5 named viewpoints

**Settings**

- Three built-in presets: Clean, Full Detail, Performance
- 15 individual toggles for every visual layer
- Settings persist across sessions via VS Code global state

**Performance & utility**

- Performance mode — instanced mesh rendering for large repos (500+ files)
- Export as PNG — saves a screenshot of the current view
- Live file watcher — cosmos refreshes when files are added, deleted, or changed
- `.cosmosignore` — exclude files and folders using glob patterns
- Onboarding overlay on first launch
