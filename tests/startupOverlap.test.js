/**
 * @jest-environment jsdom
 *
 * Startup phases that do not depend on each other must overlap: the cached
 * library read starts as soon as IndexedDB is open, and service worker
 * registration never holds up the first screen.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const load = (sandbox, rel) => vm.runInContext(
  fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+(const|let|async function|function)\s+/g, '$1 '),
  sandbox
);

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

const tick = () => new Promise(r => setTimeout(r, 20));

function setup(overrides = {}, register = async () => ({ update() {}, addEventListener() {} })) {
  const appState = {
    openOfflineDB: jest.fn(async () => {}),
    getDeviceLibraries: jest.fn(async () => []),
    initializeDownloadQueue: jest.fn(async () => {}),
    initializeJWTCapture: jest.fn(async () => {}),
    loadLibraryCacheFromDB: jest.fn(async () => ({ data: { 'mock-lib': { publishers: {} } } })),
    getAllDownloadedComicIds: jest.fn(async () => new Set()),
    estimateLibrarySize: () => 1,
    applyFilterAndRender: jest.fn(),
    fetchLibraryFull: jest.fn(async () => {}),
    router: { navigate: jest.fn() },
    location: { search: '' },
    ...overrides
  };
  const sandbox = {
    window, document, console, localStorage: window.localStorage, location: { port: '' },
    navigator: { onLine: true, serviceWorker: { register: jest.fn(register) } },
    setTimeout, clearTimeout, AbortController, requestAnimationFrame: cb => cb(),
    fetch: jest.fn(async () => ({ ok: false, json: async () => ({}) })),
    state: appState, canonicalGlobal: appState,
    escapeHtml: s => s, createErrorMessage: s => s, getRelativePath: () => '/', rootFolderListContainer: null,
    isAppOnline: () => true, applyDefaultStartupFilter: jest.fn(), applyDisplayInfoToLibrary: jest.fn(),
    checkServerConnectivity: jest.fn(async () => true)
  };
  vm.createContext(sandbox);
  load(sandbox, 'public/js/app/library-loader.js');
  load(sandbox, 'public/js/app/bootstrap.js');
  return { sandbox, app: appState };
}

describe('overlapping startup work', () => {
  test('a service worker registration that never settles does not delay navigation', async () => {
    const { sandbox, app } = setup({}, () => new Promise(() => {}));
    sandbox.initializeApp();
    await tick();
    expect(sandbox.navigator.serviceWorker.register).toHaveBeenCalledTimes(1);
    expect(app.router.navigate).toHaveBeenCalledTimes(1);
  });

  test('the cached library read starts once the database opens, while other storage work is pending', async () => {
    const db = deferred();
    const devices = deferred();
    const { sandbox, app } = setup({ openOfflineDB: jest.fn(() => db.promise), getDeviceLibraries: jest.fn(() => devices.promise) });
    const done = sandbox.initializeApp();
    await tick();
    expect(app.loadLibraryCacheFromDB).not.toHaveBeenCalled();

    db.resolve();
    await tick();
    expect(app.loadLibraryCacheFromDB).toHaveBeenCalledTimes(1);
    expect(app.initializeDownloadQueue).toHaveBeenCalledTimes(1);
    expect(app.router.navigate).not.toHaveBeenCalled(); // device libraries decide the first screen

    devices.resolve([]);
    await done;
    expect(app.loadLibraryCacheFromDB).toHaveBeenCalledTimes(1); // early read is reused, not repeated
    expect(app.router.navigate).toHaveBeenCalledTimes(1);
  });

  test('a failed early cache read still falls back to the server', async () => {
    const { sandbox, app } = setup({ loadLibraryCacheFromDB: jest.fn(async () => { throw new Error('mock read failure'); }) });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await sandbox.initializeApp();
    warn.mockRestore();
    expect(app.fetchLibraryFull).toHaveBeenCalledTimes(1);
    expect(app.router.navigate).toHaveBeenCalledTimes(1);
  });
});
