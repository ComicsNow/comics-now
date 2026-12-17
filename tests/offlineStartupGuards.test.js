/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadModuleInSandbox(relPath, sandbox) {
  const filePath = path.resolve(__dirname, '..', relPath);
  const content = fs.readFileSync(filePath, 'utf8')
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?/gm, '')
    .replace(/export\s+\{[\s\S]*?\};?/gm, '')
    .replace(/export\s+async\s+function\s+/g, 'async function ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/export\s+const\s+/g, 'const ')
    .replace(/export\s+class\s+(\w+)/g, 'var $1 = class $1');
  vm.runInContext(content, sandbox);
}

describe('Offline Startup & Background Guards', () => {
  test('bootstrap loadInitialData skips manga-mode-preference and smart-list prefetches when navigator.onLine is false', async () => {
    const loadLibraryOfflineFirst = jest.fn().mockResolvedValue();
    const fetchAndCacheReadingLists = jest.fn().mockResolvedValue([]);
    const fetchAllStoryArcs = jest.fn().mockResolvedValue([]);
    const fetchMock = jest.fn();

    const state = {
      API_BASE_URL: 'http://localhost:3000',
      LibrarySmartLists: {
        fetchAndCacheReadingLists,
        fetchAllStoryArcs
      }
    };

    const sandbox = {
      window,
      document,
      console,
      navigator: { onLine: false },
      state,
      canonicalGlobal: state,
      escapeHtml: s => s,
      createErrorMessage: s => s,
      getRelativePath: () => '/',
      rootFolderListContainer: null,
      isAppOnline: () => true, // even if stale true, navigator.onLine === false must win
      loadLibraryOfflineFirst,
      applyDefaultStartupFilter: jest.fn(),
      fetch: fetchMock,
      AbortController,
      setTimeout,
      clearTimeout
    };
    vm.createContext(sandbox);
    loadModuleInSandbox('public/js/app/bootstrap.js', sandbox);

    await sandbox.loadInitialData();

    expect(loadLibraryOfflineFirst).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fetchAndCacheReadingLists).not.toHaveBeenCalled();
    expect(fetchAllStoryArcs).not.toHaveBeenCalled();
  });

  test('publisher-match fetchAndCacheReadingLists skips /api/v1/reading-lists when offline', async () => {
    const fetchMock = jest.fn();
    const sandbox = {
      window,
      document,
      console,
      navigator: { onLine: false },
      state: {},
      fetch: fetchMock,
      AbortController,
      setTimeout,
      clearTimeout
    };
    vm.createContext(sandbox);
    loadModuleInSandbox('public/js/library/smartlists/publisher-match.js', sandbox);

    const lists = await sandbox.fetchAndCacheReadingLists();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(lists).toEqual([]);
  });

  test('story-arcs fetchAllStoryArcs skips network fetch and returns session-cached arcs when offline', async () => {
    const fetchMock = jest.fn();
    const cachedArcs = [{ id: 'arc-1', title: 'Secret Wars', publisher: 'Marvel' }];
    const sessionStorageMock = {
      getItem: jest.fn((key) => key === 'comicsNow_storyArcs_both' ? JSON.stringify(cachedArcs) : null),
      setItem: jest.fn()
    };

    const sandbox = {
      window,
      document,
      console,
      navigator: { onLine: false },
      sessionStorage: sessionStorageMock,
      state: { API_BASE_URL: 'http://localhost:3000' },
      getStoryArcEditionPreference: () => 'both',
      isPubMatch: (a, b) => a === b,
      fetch: fetchMock
    };
    vm.createContext(sandbox);
    loadModuleInSandbox('public/js/library/smartlists/story-arcs.js', sandbox);

    const arcs = await sandbox.fetchAllStoryArcs('both');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(arcs).toEqual(cachedArcs);
  });

  test('SyncManager initialize and initializeDevice skip network fetches when offline and restore saved device info', async () => {
    const fetchMock = jest.fn();
    const localStorageMock = {
      getItem: jest.fn((key) => {
        if (key === 'comicsNow_deviceId') return 'dev-123';
        if (key === 'comicsNow_deviceName') return 'Tablet';
        if (key === 'comicsNow_deviceFingerprint') return 'fp-123';
        return null;
      }),
      setItem: jest.fn(),
      removeItem: jest.fn()
    };

    const sandbox = {
      window,
      document,
      console,
      navigator: { onLine: false, userAgent: 'jest' },
      localStorage: localStorageMock,
      state: { API_BASE_URL: 'http://localhost:3000' },
      debugLog: jest.fn(),
      loadIgnoredSyncPoints: () => new Set(),
      saveIgnoredSyncPoints: jest.fn(),
      markSyncPointAsIgnored: jest.fn(),
      clearIgnoredSyncPoint: jest.fn(),
      isSyncPointIgnored: jest.fn(),
      generateFingerprint: () => 'fp-123',
      getDeviceInfo: () => ({}),
      getBrowserInfo: () => ({}),
      generateAutoDeviceName: () => 'Device',
      renameDeviceOnServer: jest.fn(),
      updateLocalProgressAndCounts: jest.fn(),
      createSyncModal: jest.fn(),
      createDeviceSelectionModal: jest.fn(),
      showSyncNotification: jest.fn(),
      SyncStream: function SyncStream() {},
      fetch: fetchMock
    };
    vm.createContext(sandbox);
    loadModuleInSandbox('public/js/sync/manager.js', sandbox);

    const mgr = new sandbox.SyncManager();
    await mgr.initialize();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mgr.deviceId).toBe('dev-123');
    expect(mgr.deviceName).toBe('Tablet');
  });

  test('backgroundSyncOperations skips syncManager.initializeDevice and removeStaleDownloads when offline', async () => {
    const initializeDevice = jest.fn().mockResolvedValue(null);
    const getAllDownloadedComicIds = jest.fn().mockResolvedValue(new Set());
    const removeStaleDownloads = jest.fn().mockResolvedValue();
    const rebuildDownloadedComics = jest.fn().mockResolvedValue();

    const state = {
      currentView: 'downloaded',
      syncManager: { initializeDevice },
      getAllDownloadedComicIds,
      removeStaleDownloads,
      rebuildDownloadedComics,
      updateFilterButtonCounts: jest.fn()
    };

    const sandbox = {
      window,
      document,
      console,
      navigator: { onLine: false },
      state,
      debugLog: jest.fn(),
      requestAnimationFrame: (cb) => cb()
    };
    vm.createContext(sandbox);
    loadModuleInSandbox('public/js/library/data.js', sandbox);

    await sandbox.backgroundSyncOperations();

    expect(initializeDevice).not.toHaveBeenCalled();
    expect(removeStaleDownloads).not.toHaveBeenCalled();
    expect(getAllDownloadedComicIds).toHaveBeenCalledTimes(1);
    expect(rebuildDownloadedComics).toHaveBeenCalledWith({ skipRender: true });
  });
});
