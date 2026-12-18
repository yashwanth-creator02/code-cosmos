// src/extension.ts

import * as vscode from 'vscode';
import * as path from 'path';
import { initLogger, logger } from './utils/logger';
import { buildFileTree } from './core/fileTree';
import { CosmosPanel } from './panel/CosmosPanel';
import { CosmosData, StarNode } from './types';
import {
  readCosmosCache,
  writeCosmosCache,
  computeFingerprint,
  fingerprintsMatch,
  makeProjectId,
  selectReusableFileDeps,
  FingerprintResult,
} from './core/cosmosCache';
import { ProgressCallback, noopProgress } from './core/progress';
import { resolveCrossRootDependencies, loadResolutionSettings } from './core/dependencyParser';
import { coverageKey, parseCobertura, parseLcov } from './core/coverage';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * The spacing between different workspace "galaxies" in the 3D scene.
 */
const GALAXY_SPACING = 2000;
/**
 * The threshold for a "large" repository, used to prompt for performance mode.
 */
const LARGE_REPO_THRESHOLD = 500;
/**
 * The debounce time in milliseconds for rebuilding the cosmos after file changes.
 */
const REBUILD_DEBOUNCE_MS = 5000;
/**
 * File path prefixes to ignore when watching for changes.
 * `.cosmos` also covers `.cosmos.cache` — writing either one must not trigger a rebuild.
 */
const EXCLUDED_WATCH_PREFIXES = ['node_modules', '.git', 'dist', 'build', 'out', '.cosmos'];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Prefixes folder IDs in a StarNode tree and shifts every position by the galaxy offset.
 * @param node The root node of the star tree.
 * @param prefix The prefix to apply to folder IDs.
 * @param offset The 3D offset for this folder's galaxy.
 * @returns The updated StarNode tree.
 */
function translateStarTree(
  node: StarNode,
  prefix: string,
  offset: { x: number; y: number; z: number }
): StarNode {
  return {
    ...node,
    folderId: prefix + node.folderId,
    position: {
      x: node.position.x + offset.x,
      y: node.position.y + offset.y,
      z: node.position.z + offset.z,
    },
    childNodes: node.childNodes.map((child) => translateStarTree(child, prefix, offset)),
  };
}

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

/**
 * Reads test coverage data from common coverage report files in each workspace folder.
 *
 * Supports:
 *   - LCOV (`coverage/lcov.info`, `coverage/lcov/lcov.info`, `lcov.info` at root)
 *   - Cobertura XML (`coverage/cobertura.xml`, `coverage/cobertura-coverage.xml`, `cobertura.xml` at root)
 *
 * Report paths (commonly relative to the workspace root) are normalized with
 * {@link coverageKey}, matching the absolute `CosmosFile.path` values used at lookup.
 *
 * @param workspaceFolders The workspace folders to search.
 * @returns A Map of normalized absolute file path to coverage percentage (0-100).
 */
export async function readCoverageMap(
  workspaceFolders: readonly vscode.WorkspaceFolder[]
): Promise<Map<string, number>> {
  const coverageMap = new Map<string, number>();

  for (const folder of workspaceFolders) {
    const root = folder.uri.fsPath;
    const coverageCandidates = [
      path.join(root, 'coverage', 'lcov.info'),
      path.join(root, 'coverage', 'lcov', 'lcov.info'),
      path.join(root, 'lcov.info'),
      path.join(root, 'coverage', 'cobertura.xml'),
      path.join(root, 'coverage', 'cobertura-coverage.xml'),
      path.join(root, 'cobertura.xml'),
    ];

    // First report that exists in this folder wins; each folder has its own flag
    // so a hit in one root does not skip report lookup for the remaining roots.
    let loaded = false;
    for (const candidate of coverageCandidates) {
      if (loaded) {
        break;
      }
      try {
        const raw = await vscode.workspace.fs.readFile(vscode.Uri.file(candidate));
        const content = Buffer.from(raw).toString('utf8');
        if (candidate.endsWith('.xml')) {
          parseCobertura(content, root, coverageMap);
        } else {
          parseLcov(content, root, coverageMap);
        }
        loaded = true;
      } catch {
        // Coverage file does not exist — try the next candidate.
      }
    }
  }

  return coverageMap;
}

// ---------------------------------------------------------------------------
// Cached file tree builder
//
// Computes a cheap "fingerprint" (file manifest + git HEAD, no AST/git log)
// and compares it to the cached fingerprint from .cosmos.cache. If they match,
// the cached CosmosData is returned directly — AST parsing and git log (the
// two genuinely expensive operations) are skipped entirely.
//
// If forceRebuild is true (manual refresh), the cache is bypassed entirely —
// the user explicitly asked for fresh data, e.g. after editing .cosmosignore,
// which doesn't change any file's mtime.
// ---------------------------------------------------------------------------

/**
 * Builds the file tree for a workspace folder, utilizing a cache if available and fresh.
 * @param folder The workspace folder to build the tree for.
 * @param offset The 3D offset for this folder's galaxy.
 * @param forceRebuild Whether to bypass the cache and force a full rebuild.
 * @param onProgress A callback to report build progress.
 * @returns A promise that resolves to the cosmos data and a boolean indicating if it was from cache.
 */
async function buildFileTreeCached(
  folder: vscode.WorkspaceFolder,
  offset: { x: number; y: number; z: number },
  forceRebuild: boolean,
  onProgress: ProgressCallback = noopProgress
): Promise<{ data: CosmosData; fromCache: boolean }> {
  const projectId = makeProjectId(folder.uri.fsPath);

  if (!forceRebuild) {
    const [cache, current] = await Promise.all([
      readCosmosCache(folder, projectId),
      computeFingerprint(folder),
    ]);

    if (cache) {
      const cached: FingerprintResult = {
        manifest: cache.fileManifest,
        gitHead: cache.lastKnownGitHead,
      };
      if (fingerprintsMatch(cached, current)) {
        logger.log(`.cosmos.cache hit for ${folder.name} — skipping AST parse + git log`);
        // Cache hit — one callback so the UI can show "Loaded from cache".
        onProgress('cache', 1, 1);
        // Reapply offset — it's a layout positioning value, not derived data,
        // and is recomputed per-build based on workspace ordering.
        const data: CosmosData = {
          ...cache.data,
          folders: {
            ...cache.data.folders,
            '.': { ...cache.data.folders['.'], offset },
          },
        };
        return { data, fromCache: true };
      }
      logger.log(`.cosmos.cache stale for ${folder.name} — rebuilding`);
    } else {
      logger.log(`.cosmos.cache miss for ${folder.name} — building`);
    }

    // History is keyed by git HEAD. If HEAD did not move, the expensive
    // `repo.log` + `diffBetween` pass would produce the same commit data —
    // reuse it and only refresh working-tree flags (uncommitted changes).
    const reuseGit =
      cache && cache.lastKnownGitHead === current.gitHead && cache.data.gitData?.available
        ? cache.data.gitData
        : undefined;

    const settings = await loadResolutionSettings(folder.uri.fsPath);
    const settingsSignature = JSON.stringify(settings);
    const reusableDeps = cache
      ? selectReusableFileDeps(cache, current, settingsSignature)
      : undefined;
    const data = await buildFileTree(
      folder,
      offset,
      onProgress,
      reuseGit,
      reusableDeps,
      settings
    );
    await writeCosmosCache(folder, projectId, data, current, settingsSignature);
    return { data, fromCache: false };
  }

  // Force path — used by manual refresh. Still write a fresh cache afterwards
  // so the next normal load benefits from it.
  const [settings, fingerprint] = await Promise.all([
    loadResolutionSettings(folder.uri.fsPath),
    computeFingerprint(folder),
  ]);
  const data = await buildFileTree(folder, offset, onProgress, undefined, undefined, settings);
  await writeCosmosCache(folder, projectId, data, fingerprint, JSON.stringify(settings));
  return { data, fromCache: false };
}

/**
 * Builds the cosmos data for all workspace folders.
 * @param workspaceFolders The list of workspace folders to build.
 * @param forceRebuild Whether to force a rebuild of all folders.
 * @param onProgress A callback to report overall progress.
 * @returns A promise that resolves to the combined cosmos data and whether every folder came from cache.
 */
export async function buildAllWorkspaces(
  workspaceFolders: readonly vscode.WorkspaceFolder[],
  forceRebuild = false,
  onProgress: ProgressCallback = noopProgress
): Promise<{ data: CosmosData; fromCache: boolean }> {
  const allData: CosmosData = {
    files: {},
    folders: {},
    dependencies: [],
    rootFolderId: '.',
    workspaceRoots: {},
    starTree: null,
    gitData: null,
  };
  // Coverage percentages keyed by absolute file path, shared across folders.
  const coverage = await readCoverageMap(workspaceFolders);

  const totalFolders = workspaceFolders.length || 1;
  const galaxyRoots: StarNode[] = [];
  let allFromCache = workspaceFolders.length > 0;

  for (let i = 0; i < workspaceFolders.length; i++) {
    const folder = workspaceFolders[i];
    const offset = {
      x: (i - (workspaceFolders.length - 1) / 2) * GALAXY_SPACING,
      y: 0,
      z: 0,
    };

    // Wrap onProgress so each folder's 0-100% maps to its 1/totalFolders slice
    // of the overall progress. With one workspace folder (the common case)
    // this is a 1:1 pass-through.
    const folderIndex = i;
    const folderProgress: ProgressCallback = (phase, current, total) => {
      onProgress(phase, folderIndex * total + current, totalFolders * total);
    };

    const { data, fromCache } = await buildFileTreeCached(
      folder,
      offset,
      forceRebuild,
      folderProgress
    );
    allFromCache = allFromCache && fromCache;
    const prefix = `${folder.name}:`;

    for (const [name, root] of Object.entries(data.workspaceRoots)) {
      allData.workspaceRoots[name] = root;
    }
    for (const [id, file] of Object.entries(data.files)) {
      allData.files[prefix + id] = {
        ...file,
        id: prefix + id,
        folderId: prefix + file.folderId,
        coverage: coverage.get(coverageKey(file.path)),
      };
    }
    for (const [id, folderData] of Object.entries(data.folders)) {
      allData.folders[prefix + id] = {
        ...folderData,
        id: prefix + id,
        parentId: folderData.parentId ? prefix + folderData.parentId : null,
        fileIds: folderData.fileIds.map((fid) => prefix + fid),
        childFolderIds: folderData.childFolderIds.map((cid) => prefix + cid),
      };
    }
    allData.dependencies.push(
      ...data.dependencies.map((dep) => ({
        ...dep,
        sourceId: prefix + dep.sourceId,
        targetId: prefix + dep.targetId,
      }))
    );

    if (data.starTree) {
      // Every workspace folder is its own galaxy, shifted by its offset.
      galaxyRoots.push(...translateStarTree(data.starTree, prefix, offset).childNodes);
      allData.starTree = {
        folderId: '.',
        position: { x: 0, y: 0, z: 0 },
        depth: 0,
        childNodes: galaxyRoots,
        subtreeFileCount: 0,
      };
    }
    if (allData.rootFolderId === '.') {
      allData.rootFolderId = prefix + '.';
    }

    if (data.gitData?.available) {
      if (!allData.gitData) {
        allData.gitData = { branch: data.gitData.branch, fileInfo: {}, available: true };
      }
      for (const [fileId, info] of Object.entries(data.gitData.fileInfo)) {
        allData.gitData.fileInfo[prefix + fileId] = info;
      }
    }
  }

  if (!allData.gitData) {
    allData.gitData = { branch: 'unknown', fileInfo: {}, available: false };
  }

  if (workspaceFolders.length > 1) {
    // `fromCache` reflects the per-folder cache lookups; cross-root resolution
    // uses its own in-memory parse cache and may still read files on the first run.
    const crossRootDeps = await resolveCrossRootDependencies(
      allData,
      allData.workspaceRoots
    );
    allData.dependencies.push(...crossRootDeps);
  }

  return { data: allData, fromCache: allFromCache };
}

// ---------------------------------------------------------------------------
// Extension lifecycle
// ---------------------------------------------------------------------------

/**
 * Activates the Code Cosmos extension.
 * @param context The extension context.
 */
export function activate(context: vscode.ExtensionContext) {
  initLogger(context);
  logger.log('Code Cosmos activating');

  const workspaceFolders = vscode.workspace.workspaceFolders || [];

  // ---------------------------------------------------------------------------
  // Register the sidebar view provider.
  // VS Code calls resolveWebviewView() when the user first opens the panel.
  // retainContextWhenHidden: true keeps the WebGL canvas alive when sidebar
  // is collapsed so the 3D scene doesn't need to rebuild on every toggle.
  // ---------------------------------------------------------------------------
  const cosmosPanel = new CosmosPanel(context.extensionUri, context);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(CosmosPanel.viewType, cosmosPanel, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  // ---------------------------------------------------------------------------
  // Scan lock — prevents concurrent scans from running simultaneously.
  // If the user clicks the sidebar icon repeatedly, only the first scan runs.
  // ---------------------------------------------------------------------------
  let scanRunning = false;

  // ---------------------------------------------------------------------------
  // Phase weights for overall percentage calculation.
  // scan = fast (5%), parse = slow (55%), git = slow (40%).
  // These are approximate but directionally correct for most repos.
  // ---------------------------------------------------------------------------
  const PHASE_WEIGHTS: Array<[string, number]> = [
    ['scan', 0.05],
    ['parse', 0.55],
    ['git', 0.4],
  ];

  /**
   * Maps a phase + fraction to an overall percentage using PHASE_WEIGHTS.
   * @param phase The current phase name.
   * @param fraction Progress within the phase (0..1).
   * @returns The overall percentage (0..99).
   */
  function phasePercent(phase: string, fraction: number): number {
    let start = 0;
    for (const [name, weight] of PHASE_WEIGHTS) {
      if (name === phase) {
        return Math.round((start + fraction * weight) * 100);
      }
      start += weight;
    }
    return 99;
  }

  /**
   * Creates a progress callback that updates the webview with the current scan progress.
   * @returns A ProgressCallback function.
   */
  function makeProgressCallback(): ProgressCallback {
    let lastPercent = -1;
    return (phase, current, total) => {
      // Cache hit — report instant 100% so loading screen dismisses quickly
      if (phase === 'cache') {
        if (lastPercent !== 100) {
          lastPercent = 100;
          cosmosPanel.sendMessage({
            type: 'SCAN_PROGRESS',
            payload: { percent: 100, phase: 'cache', message: 'Loaded from cache' },
          });
        }
        return;
      }

      const phaseProgress = total > 0 ? current / total : 1;
      let percent = phasePercent(phase, phaseProgress);

      percent = Math.min(99, percent); // never hit 100 until LOAD_UNIVERSE lands

      if (percent === lastPercent) {
        return;
      } // no-op duplicate
      lastPercent = percent;

      const phaseLabels: Record<string, string> = {
        scan: 'Scanning files',
        parse: `Parsing dependencies (${current}/${total})`,
        git: `Reading git history (${current}/${total} commits)`,
      };

      cosmosPanel.sendMessage({
        type: 'SCAN_PROGRESS',
        payload: {
          percent,
          phase,
          message: phaseLabels[phase] ?? phase,
        },
      });
    };
  }

  // ---------------------------------------------------------------------------
  // Helper: load data and push to panel
  // ---------------------------------------------------------------------------
  /**
   * Orchestrates the loading of cosmos data and sending it to the panel.
   * @param forceRebuild Whether to force a full rebuild.
   * @returns A promise that resolves when loading is complete.
   */
  async function loadAndSend(forceRebuild = false): Promise<void> {
    if (workspaceFolders.length === 0) {
      vscode.window.showWarningMessage('Code Cosmos: No workspace folder is open.');
      return;
    }

    // Scan lock — if a scan is already in progress, skip the duplicate
    if (scanRunning) {
      logger.log('Scan already running — ignoring duplicate request');
      vscode.window.showInformationMessage('Code Cosmos: Scan already in progress...');
      return;
    }

    scanRunning = true;

    try {
      // Signal scan start to webview immediately so loading screen appears
      cosmosPanel.sendMessage({
        type: 'SCAN_PROGRESS',
        payload: { percent: 0, phase: 'scan', message: 'Starting scan...' },
      });

      // Cache validation happens once per folder inside buildAllWorkspaces
      // (fingerprint walk + one git HEAD read each). No pre-check here — it
      // would walk every file twice.
      const progressCb = makeProgressCallback();
      const { data: allData, fromCache } = await buildAllWorkspaces(
        workspaceFolders,
        forceRebuild,
        progressCb
      );
      const fileCount = Object.keys(allData.files).length;
      const folderCount = Object.keys(allData.folders).length;

      if (fileCount === 0) {
        scanRunning = false;
        vscode.window.showWarningMessage(
          'Code Cosmos: No files found. Check your .cosmosignore or open a different folder.'
        );
        return;
      }

      // Performance mode prompt for large repos (>500 files) — shown only on
      // first load, not on cache-hit rebuilds. The settings value is written
      // to the .cosmos file so subsequent loads skip the prompt.
      if (!fromCache && fileCount > LARGE_REPO_THRESHOLD) {
        const existingSettings = await cosmosPanel.loadSettingsFromCosmosFile(workspaceFolders[0]);
        // Only prompt if performance mode isn't already explicitly set
        if (!existingSettings.performanceMode) {
          const choice = await vscode.window.showWarningMessage(
            `Code Cosmos: ${fileCount} files found — large project. Enable Performance Mode for smoother rendering?`,
            'Yes, enable',
            'No thanks',
            'Always ask'
          );
          if (choice === 'Yes, enable') {
            const updated = { ...existingSettings, performanceMode: true };
            cosmosPanel.sendSettings(updated);
            cosmosPanel.sendMessage({ type: 'SAVE_SETTINGS' as any, payload: updated });
          }
          // 'No thanks' continues with current settings
          // 'Always ask' / dismissed = do nothing, prompt again next time
        }
      }

      // Signal render phase starting (100% overall is set when LOAD_UNIVERSE arrives)
      cosmosPanel.sendMessage({
        type: 'SCAN_PROGRESS',
        payload: { percent: 99, phase: 'render', message: 'Building cosmos...' },
      });

      cosmosPanel.sendMessage({ type: 'LOAD_UNIVERSE', payload: allData });

      const settings = await cosmosPanel.loadSettingsFromCosmosFile(workspaceFolders[0]);
      cosmosPanel.sendSettings(settings);

      const navigation = await cosmosPanel.loadNavigationFromCosmosFile(workspaceFolders[0]);
      cosmosPanel.sendNavigation(navigation);

      logger.log(`Load complete: ${fileCount} files, ${folderCount} folders`);
    } finally {
      scanRunning = false;
    }
  }

  // ---------------------------------------------------------------------------
  // openCosmos command: focuses the sidebar and triggers a load
  // ---------------------------------------------------------------------------
  context.subscriptions.push(
    vscode.commands.registerCommand('code-cosmos.openCosmos', async () => {
      try {
        logger.log('openCosmos fired');
        await vscode.commands.executeCommand('codeCosmos.sidebarView.focus');
        await loadAndSend();
        setupWatcherAndListeners();
      } catch (err) {
        logger.error(`openCosmos failed: ${err}`);
        vscode.window.showErrorMessage(`Code Cosmos error: ${err}`);
      }
    })
  );

  // ---------------------------------------------------------------------------
  // refreshCosmos command — force rebuild, bypasses cache
  // ---------------------------------------------------------------------------
  context.subscriptions.push(
    vscode.commands.registerCommand('code-cosmos.refreshCosmos', async () => {
      try {
        await loadAndSend(true); // forceRebuild=true
      } catch (err) {
        logger.error(`refreshCosmos failed: ${err}`);
      }
    })
  );

  // ---------------------------------------------------------------------------
  // Auto-build when sidebar panel first becomes visible.
  // VS Code calls resolveWebviewView() when the user clicks the Activity Bar
  // icon — we hook into that moment to start the scan automatically, so the
  // developer doesn't have to run a separate command.
  // ---------------------------------------------------------------------------
  cosmosPanel.onFirstResolve(async () => {
    logger.log('Sidebar first resolved — auto-building');
    await loadAndSend();
    setupWatcherAndListeners();
  });

  // ---------------------------------------------------------------------------
  // Watcher + editor sync — set up once after first load
  // ---------------------------------------------------------------------------
  let watcherSetup = false;

  /**
   * Sets up file watchers and editor listeners for synchronization.
   */
  function setupWatcherAndListeners(): void {
    if (watcherSetup) {
      return;
    }
    watcherSetup = true;

    cosmosPanel.setRefreshCallback(async () => {
      logger.log('Manual refresh');
      await loadAndSend(true); // forceRebuild=true
    });

    // Active editor → beacon chip
    const editorListener = vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor && CosmosPanel.currentPanel) {
        const uri = editor.document.uri;
        const folder = vscode.workspace.getWorkspaceFolder(uri);
        if (folder) {
          const relativePath = vscode.workspace.asRelativePath(uri, false);
          const fileId = `${folder.name}:${relativePath}`;
          CosmosPanel.currentPanel.sendMessage({ type: 'FOCUS_FILE', payload: { fileId } });
        }
      }
    });
    context.subscriptions.push(editorListener);

    // File watcher
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    let debounceTimer: NodeJS.Timeout | null = null;
    let panelIsVisible = true;

    cosmosPanel.onVisibilityChange((visible) => {
      panelIsVisible = visible;
    });

    // Only rebuild on visibility if the cosmos is stale (file watcher marked it dirty).
    // Previously this rebuilt on every sidebar focus — even switching tabs in VS Code
    // triggered a full rescan, causing the "rebuilding itself" behaviour.
    let isStale = false;
    cosmosPanel.onBecomeVisible(async () => {
      panelIsVisible = true;
      if (isStale) {
        logger.log('Panel became visible and cosmos is stale — rebuilding');
        isStale = false;
        await loadAndSend();
      } else {
        logger.log('Panel became visible — cosmos is fresh, no rebuild needed');
      }
    });

    /**
     * Handles file system change events.
     * @param uri The URI of the changed file.
     */
    const handleChange = (uri: vscode.Uri) => {
      const relativePath = vscode.workspace.asRelativePath(uri);
      if (EXCLUDED_WATCH_PREFIXES.some((e) => relativePath.startsWith(e))) {
        return;
      }

      logger.log(`File changed: ${relativePath}`);
      CosmosPanel.currentPanel?.sendMessage({ type: 'COSMOS_STALE', payload: {} });
      isStale = true;

      if (!panelIsVisible) {
        return;
      }

      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(async () => {
        logger.log('Auto-rebuilding...');
        isStale = false;
        await loadAndSend();
      }, REBUILD_DEBOUNCE_MS);
    };

    watcher.onDidCreate(handleChange);
    watcher.onDidDelete(handleChange);
    watcher.onDidChange(handleChange);

    cosmosPanel.onDispose(() => {
      watcher.dispose();
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
    });

    context.subscriptions.push(watcher);
  }

  logger.log('Code Cosmos activated');
}

/**
 * Deactivates the Code Cosmos extension.
 */
export function deactivate() {
  logger.log('Code Cosmos deactivated');
}
