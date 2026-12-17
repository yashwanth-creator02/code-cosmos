// webview/main.ts

import { sendToExtension, onMessageFromExtension } from './bridge/messageBridge';
import { Universe } from './universe/Universe';
import { CosmosData, SettingsState, NavigationData } from '../src/types';

/** The singleton Universe instance managing the 3D scene. */
let universe: Universe | null = null;
/** Settings received before the universe was initialized. */
let pendingSettings: SettingsState | null = null;
/** Navigation data received before the universe was initialized. */
let pendingNavigation: NavigationData | null = null;

// ---------------------------------------------------------------------------
// Loading screen with live percentage and phase label
// ---------------------------------------------------------------------------

/**
 * Updates the visual loading overlay with current progress and status.
 *
 * @param percent - Completion percentage (0-100).
 * @param phase - Current processing phase (affects bar color).
 * @param message - Status message to display.
 */
function updateLoadingScreen(percent: number, phase: string, message: string): void {
  const overlay = document.getElementById('loading-overlay');
  const bar = document.getElementById('loading-bar');
  const pct = document.getElementById('loading-pct');
  const msg = document.getElementById('loading-text');

  if (!overlay) {return;}

  // Show the overlay if hidden (e.g. during a rebuild after initial load)
  if (overlay.style.display === 'none') {
    overlay.style.display = 'flex';
    overlay.style.opacity = '0';
    requestAnimationFrame(() => {
      overlay.style.transition = 'opacity 0.3s ease';
      overlay.style.opacity = '1';
    });
  }

  if (bar) {
    bar.style.width = `${percent}%`;
    // Color shifts with phase: blue for scan/parse, green for git/render
    if (phase === 'git' || phase === 'render' || phase === 'cache') {
      bar.style.background = 'linear-gradient(90deg, #00c853, #00e676)';
    } else {
      bar.style.background = 'linear-gradient(90deg, var(--accent-blue), #80d8ff)';
    }
  }

  if (pct) {
    pct.textContent = `${percent}%`;
  }

  if (msg) {
    msg.textContent = message;
    msg.style.color = '';
  }
}

// ---------------------------------------------------------------------------
// Stale indicator
// Shown when the extension signals the file system has changed since last build.
// Cleared when a fresh LOAD_UNIVERSE arrives.
// ---------------------------------------------------------------------------

/**
 * Shows the "stale data" indicator when filesystem changes are detected.
 */
function showStaleIndicator(): void {
  let indicator = document.getElementById('stale-indicator');
  if (!indicator) {
    indicator = document.createElement('div');
    indicator.id = 'stale-indicator';
    indicator.style.cssText = `
      position: fixed;
      bottom: 16px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(255, 160, 0, 0.15);
      border: 1px solid rgba(255, 160, 0, 0.4);
      color: rgba(255, 200, 80, 0.9);
      padding: 6px 16px;
      border-radius: 20px;
      font-size: 11px;
      letter-spacing: 0.03em;
      backdrop-filter: blur(8px);
      cursor: pointer;
      z-index: 9999;
      transition: opacity 0.3s ease;
      user-select: none;
    `;
    indicator.textContent = '⟳  Files changed — click to refresh';
    indicator.addEventListener('click', () => {
      sendToExtension({ type: 'REFRESH' });
      hideStaleIndicator();
    });
    document.body.appendChild(indicator);
  }
  indicator.style.opacity = '1';
  indicator.style.display = 'block';
}

/**
 * Hides the "stale data" indicator.
 */
function hideStaleIndicator(): void {
  const indicator = document.getElementById('stale-indicator');
  if (indicator) {
    indicator.style.opacity = '0';
    setTimeout(() => {
      if (indicator) {indicator.style.display = 'none';}
    }, 300);
  }
}

// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

/**
 * Main message loop receiving commands from the VS Code extension.
 */
onMessageFromExtension((message: any) => {
  switch (message.type) {
    case 'SCAN_PROGRESS': {
      const { percent, phase, message: msg } = message.payload;
      updateLoadingScreen(percent, phase, msg);
      break;
    }
    case 'APPLY_SETTINGS':
      if (universe) {
        universe.applySettings(message.payload);
      } else {
        pendingSettings = message.payload;
      }
      break;

    case 'APPLY_NAVIGATION':
      if (universe) {
        universe.applyNavigation(message.payload);
      } else {
        pendingNavigation = message.payload;
      }
      break;

    case 'LOAD_UNIVERSE': {
      // Fresh data arrived — complete the progress bar then fade out
      hideStaleIndicator();
      updateLoadingScreen(100, 'render', 'Building cosmos...');

      const loadingText = document.getElementById('loading-text');
      if (loadingText) {
        loadingText.textContent = 'Building universe...';
        loadingText.style.color = ''; // reset any previous error colour
        loadingText.style.fontSize = '';
      }

      // Show overlay if it was hidden (subsequent rebuild)
      const loadingOverlay = document.getElementById('loading-overlay');
      if (loadingOverlay && loadingOverlay.style.display === 'none') {
        loadingOverlay.style.opacity = '0';
        loadingOverlay.style.display = 'flex';
        requestAnimationFrame(() => {
          loadingOverlay.style.transition = 'opacity 0.3s ease';
          loadingOverlay.style.opacity = '1';
        });
      }

      const doBuild = () => {
        if (!universe) {
          setTimeout(doBuild, 50);
          return;
        }

        setTimeout(() => {
          try {
            universe!.build(message.payload as CosmosData);

            const overlay = document.getElementById('loading-overlay');
            if (overlay) {
              overlay.style.transition = 'opacity 0.8s ease';
              overlay.style.opacity = '0';
              setTimeout(() => {
                if (overlay) {overlay.style.display = 'none';}
              }, 800);
            }
          } catch (err) {
            // Show error in the loading overlay rather than silently failing
            const overlay = document.getElementById('loading-overlay');
            const textEl = document.getElementById('loading-text');
            if (overlay) {
              overlay.style.display = 'flex';
              overlay.style.opacity = '1';
            }
            if (textEl) {
              textEl.textContent = `Failed to build cosmos: ${err}`;
              textEl.style.color = '#ff5252';
              textEl.style.fontSize = '12px';
            }
          }
        }, 100);
      };

      doBuild();
      break;
    }

    case 'FOCUS_FILE':
      if (universe) {
        universe.focusOnFile(message.payload.fileId);
      }
      break;

    case 'COSMOS_STALE':
      // File system changed since last build — show non-intrusive refresh prompt
      showStaleIndicator();
      break;
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

window.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('cosmos-canvas') as HTMLCanvasElement;
  universe = new Universe(canvas);

  if (pendingSettings) {
    universe.applySettings(pendingSettings);
    pendingSettings = null;
  }

  if (pendingNavigation) {
    universe.applyNavigation(pendingNavigation);
    pendingNavigation = null;
  }

  sendToExtension({ type: 'READY' });
});
