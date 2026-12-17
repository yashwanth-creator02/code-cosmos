# OpenCode Agent Guidelines for Code Cosmos

This document provides essential context for agents working in this repository to ensure efficient and accurate operations.

## Project Structure & Key Areas

*   **VS Code Extension (TypeScript):** The core logic is a VS Code Extension.
*   **`src/`:** Contains the main extension host code.
*   **`webview/`:** Contains the Three.js-based webview rendering code.
*   **`out/`:** Compiled JavaScript output directory. Do not edit files in `out/` directly.

## Development Commands

*   **Full Setup & Dev Start:** `npm run start` (compiles, builds webview, formats, and lints).
*   **Compile Extension:** `npm run compile` (cleans `out/` then compiles `src/`).
*   **Watch Extension:** `npm run watch` (watches `src/` for changes).
*   **Build Webview:** `npm run build:webview` (builds the `webview/` assets).
*   **Watch Webview:** `npm run watch:webview` (watches `webview/` for changes).

## Verification & Quality Checks

*   **Type Check:** `npm run typecheck`
*   **Lint:** `npm run lint`
*   **Format:** `npm run format` (automatically formats code with Prettier).
*   **Run Tests:** `npm run test` (executes VS Code extension tests).
*   **Run Unit Tests:** `npm run test:unit` (Vitest suite in `tests/unit/`, runs in plain Node with a `vscode` stub).
*   **Check Bundle Size:** `npm run check:size` (fails if `out/extension.js` exceeds 4 MB or the webview bundle exceeds 2 MB).
*   **Check Package Contents:** `npm run check:package` (verifies `vsce ls` includes required files and excludes source, tests, docs, maps).
*   **CI:** `.github/workflows/ci.yml` runs typecheck, lint, unit tests, compile, webview build, size and package checks on every push/PR.

## Important Conventions & Gotchas

*   **File Exclusion:**
    *   Use `.cosmosignore` in the project root to exclude files/folders from Code Cosmos visualization.
    *   Common exclusions are already in `.cosmosignore` (e.g., `node_modules`, `dist`, `build`, test files).
*   **Configuration Files:**
    *   `.cosmos`: Stores personal project settings and camera bookmarks. Automatically gitignored.
    *   `.cosmos.cache`: Stores cached dependency graph and git data. Automatically gitignored and safe to delete (will be rebuilt).
*   **Monorepo Support:** Currently, each workspace folder in a monorepo renders as a separate galaxy; cross-package dependencies between roots are *not* visualized.
*   **Dynamic Imports:** `import()` expressions and `require()` calls with variable paths cannot be statically resolved and will *not* appear as dependency lines.
*   **Large Repositories:** For projects with 3,000+ files, Performance Mode is often required. Consider using `.cosmosignore` for generated files or test fixtures to improve performance.
