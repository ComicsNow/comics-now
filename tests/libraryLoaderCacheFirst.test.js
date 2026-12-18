/**
 * @jest-environment jsdom
 *
 * Offline-first startup: when a cached library exists, loadLibraryOfflineFirst
 * must resolve as soon as the cache is rendered so startup can navigate (e.g.
 * straight into the In Progress publisher view) without waiting for the
 * server refresh, which continues in the background. Without a cache it must
 * still wait for the server.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const MOCK_LIBRARY = {
  'mock-lib': { publishers: { 'Mock Pub': { series: { 'Mock Series': [{ id: 'c1', progress: { totalPages: 20, lastReadPage: 4 } }] } } } }
};

function loadLoader({ cached }) {
  let resolveServer;
  const serverDone = new Promise(r => { resolveServer = r; });
  const appGlobal = {
    loadLibraryCacheFromDB: jest.fn(async () => (cached ? { data: JSON.parse(JSON.stringify(MOCK_LIBRARY)) } : null)),
    getAllDownloadedComicIds: jest.fn(async () => new Set()),
    estimateLibrarySize: () => 1,
    applyFilterAndRender: jest.fn(),
    fetchLibraryFull: jest.fn(() => serverDone),
    backgroundSyncOperations: jest.fn(),
    _isAppInitializing: true
  };
  const sandbox = {
    window, document, console, localStorage: window.localStorage, navigator: { onLine: true },
    setTimeout, clearTimeout, requestAnimationFrame: cb => cb(),
    appGlobal,
    applyDisplayInfoToLibrary: jest.fn(),
    applyDefaultStartupFilter: jest.fn(),
    isAppOnline: () => true,
    checkServerConnectivity: jest.fn(async () => true),
    showOfflineLibraryUnavailableMessage: jest.fn(),
    rootFolderListContainer: null,
    escapeHtml: s => s
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(__dirname, '../public/js/app/library-loader.js'), 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+async\s+function\s+/g, 'async function ')
    .replace(/export\s+function\s+/g, 'function ');
  vm.runInContext(src, sandbox);
  return { sandbox, appGlobal, resolveServer };
}

const settledWithin = (promise, ms) => Promise.race([
  promise.then(() => true),
  new Promise(r => setTimeout(() => r(false), ms))
]);

describe('loadLibraryOfflineFirst cache-first startup', () => {
  test('with a cached library it resolves before the server refresh finishes', async () => {
    const { sandbox, appGlobal, resolveServer } = loadLoader({ cached: true });
    const done = sandbox.loadLibraryOfflineFirst();
    expect(await settledWithin(done, 200)).toBe(true);
    expect(appGlobal.library).toBeDefined();
    expect(sandbox.applyDefaultStartupFilter).toHaveBeenCalled();
    expect(appGlobal.fetchLibraryFull).toHaveBeenCalledTimes(1); // refresh started in background
    resolveServer();
    await appGlobal.libraryRefreshPromise;
    expect(appGlobal.libraryReady).toBe(true);
  });

  test('without a cache it waits for the server', async () => {
    const { sandbox, appGlobal, resolveServer } = loadLoader({ cached: false });
    const done = sandbox.loadLibraryOfflineFirst();
    expect(await settledWithin(done, 200)).toBe(false);
    resolveServer();
    await done;
    expect(appGlobal.fetchLibraryFull).toHaveBeenCalledTimes(1);
    expect(appGlobal.libraryReady).toBe(true);
  });
});
