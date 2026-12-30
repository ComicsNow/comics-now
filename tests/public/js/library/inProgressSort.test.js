/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadEsmAsCommonJs(relPath) {
  const fullPath = path.resolve(__dirname, '../../../..', relPath);
  let content = fs.readFileSync(fullPath, 'utf8');
  return content
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+class\s+([a-zA-Z0-9_$]+)/g, 'globalThis.$1 = class $1')
    .replace(/export\s+function\s+([a-zA-Z0-9_$]+)/g, 'globalThis.$1 = function $1')
    .replace(/export\s+async\s+function\s+([a-zA-Z0-9_$]+)/g, 'globalThis.$1 = async function $1')
    .replace(/export\s+const\s+([a-zA-Z0-9_$]+)\s*=/g, 'globalThis.$1 =')
    .replace(/export\s+let\s+([a-zA-Z0-9_$]+)\s*=/g, 'globalThis.$1 =')
    .replace(/export\s+\{[\s\S]*?\};?/g, '')
    .replace(/export\s+default\s+[\s\S]*?;?/g, '');
}

function createSandbox(initialOverrides = {}) {
  const localStorageStore = {};
  const sandbox = {
    window,
    document,
    navigator: window.navigator,
    location: window.location,
    console: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    localStorage: {
      getItem: jest.fn((k) => (k in localStorageStore ? localStorageStore[k] : null)),
      setItem: jest.fn((k, v) => { localStorageStore[k] = String(v); }),
      removeItem: jest.fn((k) => { delete localStorageStore[k]; })
    },
    requestAnimationFrame: (cb) => cb(),
    setTimeout,
    clearTimeout,
    URL,
    localStorageStore
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const storeFiles = [
    'public/js/store/bus.js',
    'public/js/store/audit-trail.js',
    'public/js/store/actions/viewer.js',
    'public/js/store/actions/navigation.js',
    'public/js/store/store.js',
    'public/js/store/proxy.js',
    'public/js/store/global.js'
  ];
  for (const f of storeFiles) {
    new vm.Script(loadEsmAsCommonJs(f)).runInContext(sandbox);
  }

  const initCode = `
    const store = new ComicsStore(${JSON.stringify({
      activeFilter: 'in-progress',
      activeSmartFilter: null,
      activeAlphaFilter: 'All',
      seriesSortOrder: 'last-read',
      inProgressSortOrder: 'last-read',
      currentView: 'comics',
      library: {},
      ...initialOverrides
    })});
    const state = createStateProxy(store);
    const actions = store.actions;
    globalThis.store = store;
    globalThis.state = state;
    globalThis.actions = actions;
    globalThis.__COMICS_STORE__ = store;
  `;
  new vm.Script(initCode).runInContext(sandbox);

  return sandbox;
}

describe('In Progress Sorting', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="filters-container">
        <div id="filter-buttons">
          <button class="filter-btn" data-filter="all">All</button>
          <button class="filter-btn" data-filter="in-progress">In Progress</button>
        </div>
        <div class="sort-mount">
          <div id="series-sort-container">
            <select id="series-sort-select">
              <option value="last-read" selected>Last Read (Newest first)</option>
              <option value="name">Name (A-Z)</option>
              <option value="date-asc">Published Date (Oldest first)</option>
              <option value="date-desc">Published Date (Newest first)</option>
            </select>
          </div>
        </div>
      </div>
      <div id="comic-list-container"></div>
    `;
  });

  test('sortInProgressComics sorts by lastReadAt descending (most recent first) by default', () => {
    const sandbox = createSandbox();
    new vm.Script(loadEsmAsCommonJs('public/js/library/render/in-progress-sort.js')).runInContext(sandbox);

    const comics = [
      { id: 'c1', name: 'Alpha #1', lastReadAt: 1000 },
      { id: 'c2', name: 'Zeta #1', lastReadAt: 3000 },
      { id: 'c3', name: 'Beta #1', lastReadAt: 2000 }
    ];

    const sorted = sandbox.sortInProgressComics(comics);
    expect(sorted.map((c) => c.id)).toEqual(['c2', 'c3', 'c1']);
    // Does not mutate input
    expect(comics.map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
  });

  test('sortInProgressComics tie-breaks equal or missing timestamps alphabetically', () => {
    const sandbox = createSandbox();
    new vm.Script(loadEsmAsCommonJs('public/js/library/render/in-progress-sort.js')).runInContext(sandbox);

    const comics = [
      { id: 'c1', name: 'Zebra #10', lastReadAt: null },
      { id: 'c2', name: 'Zebra #2', lastReadAt: 0 },
      { id: 'c3', name: 'Alpha #1', lastReadAt: 5000 },
      { id: 'c4', name: 'Beta #1' }
    ];

    const sorted = sandbox.sortInProgressComics(comics, 'last-read');
    expect(sorted.map((c) => c.id)).toEqual(['c3', 'c4', 'c2', 'c1']);
  });

  test('sortComicsByOrder / sortInProgressComics sorts alphabetically when order is "name" or "alphabetical"', () => {
    const sandbox = createSandbox({ seriesSortOrder: 'name' });
    new vm.Script(loadEsmAsCommonJs('public/js/library/render/series-sort.js')).runInContext(sandbox);
    new vm.Script(loadEsmAsCommonJs('public/js/library/render/in-progress-sort.js')).runInContext(sandbox);

    const comics = [
      { id: 'c1', name: 'Zeta #1', lastReadAt: 9000 },
      { id: 'c2', name: 'Alpha #10', lastReadAt: 1000 },
      { id: 'c3', name: 'Alpha #2', lastReadAt: 5000 }
    ];

    const sorted = sandbox.sortComicsByOrder(comics);
    expect(sorted.map((c) => c.id)).toEqual(['c3', 'c2', 'c1']);
    expect(sandbox.sortInProgressComics(comics, 'alphabetical').map((c) => c.id)).toEqual(['c3', 'c2', 'c1']);
  });

  test('navigation action setInProgressSortOrder bridges to unified seriesSortOrder and persists to localStorage', () => {
    const sandbox = createSandbox();
    expect(typeof sandbox.actions.navigation.setInProgressSortOrder).toBe('function');

    sandbox.actions.navigation.setInProgressSortOrder('alphabetical');
    expect(sandbox.state.seriesSortOrder).toBe('name');
    expect(sandbox.localStorage.setItem).toHaveBeenCalledWith('seriesSortOrder', 'name');

    sandbox.actions.navigation.setInProgressSortOrder('last-read');
    expect(sandbox.state.seriesSortOrder).toBe('last-read');
    expect(sandbox.localStorage.setItem).toHaveBeenCalledWith('seriesSortOrder', 'last-read');
  });

  test('initSeriesSortControls defaults to last-read and re-renders non-series views on change', () => {
    const sandbox = createSandbox({ activeFilter: 'in-progress', currentView: 'comics' });
    sandbox.state.applyFilterAndRender = jest.fn();

    new vm.Script(loadEsmAsCommonJs('public/js/library/render/series-sort.js')).runInContext(sandbox);
    sandbox.initSeriesSortControls();

    const select = document.getElementById('series-sort-select');
    expect(select.value).toBe('last-read');
    expect(sandbox.state.seriesSortOrder).toBe('last-read');

    select.value = 'name';
    select.dispatchEvent(new Event('change'));
    expect(sandbox.state.seriesSortOrder).toBe('name');
    expect(sandbox.localStorage.setItem).toHaveBeenCalledWith('publisher_series_sort', 'name');
    expect(sandbox.state.applyFilterAndRender).toHaveBeenCalledWith({ skipCountUpdate: true });
  });

  test('renderComicCards applies in-progress sort when activeFilter is "in-progress" and not search', () => {
    const sandbox = createSandbox({ activeFilter: 'in-progress', inProgressSortOrder: 'last-read' });
    sandbox.clearElement = (el) => { el.innerHTML = ''; };
    sandbox.render = (el, content) => { el.innerHTML = String(content); };
    sandbox.html = (strings, ...vals) => strings.reduce((a, s, i) => a + s + (vals[i] ?? ''), '');
    sandbox.showView = jest.fn();
    sandbox.createEmptyMessage = (m) => m;
    sandbox.createLoadingMessage = (m) => m;
    sandbox.getRelativePath = () => '/';
    sandbox.comicListDiv = document.createElement('div');
    sandbox.comicAlphaFilter = document.createElement('div');
    sandbox.comicListTitleH2 = document.createElement('h2');
    sandbox.smartListContainer = document.createElement('div');
    sandbox.getComicStatus = () => 'in-progress';
    sandbox.state.getComicStatus = sandbox.getComicStatus;
    sandbox.updateFilterButtonCounts = jest.fn();
    sandbox.updateBreadcrumb = jest.fn();
    sandbox.Data = {};
    sandbox.SmartLists = {};
    sandbox.renderAlphaFilter = jest.fn();
    sandbox.syncSmartFilterButtons = jest.fn();
    sandbox.mountSmartFilterHostInto = jest.fn();
    sandbox.createComicCard = (comic) => {
      const div = document.createElement('div');
      div.dataset.comicId = comic.id;
      return div;
    };
    sandbox.createContinuityGapCard = () => document.createElement('div');

    new vm.Script(loadEsmAsCommonJs('public/js/library/render/in-progress-sort.js')).runInContext(sandbox);
    new vm.Script(loadEsmAsCommonJs('public/js/library/render/comics.js')).runInContext(sandbox);

    const comics = [
      { id: 'c1', name: 'Alpha #1', lastReadAt: 100 },
      { id: 'c2', name: 'Zeta #1', lastReadAt: 500 },
      { id: 'c3', name: 'Beta #1', lastReadAt: 300 }
    ];

    sandbox.renderComicCards(comics);
    const renderedIds = Array.from(document.getElementById('comic-list-container').children).map(
      (el) => el.dataset.comicId
    );
    expect(renderedIds).toEqual(['c2', 'c3', 'c1']);

    sandbox.state.seriesSortOrder = 'name';
    sandbox.renderComicCards(comics);
    const alphaIds = Array.from(document.getElementById('comic-list-container').children).map(
      (el) => el.dataset.comicId
    );
    expect(alphaIds).toEqual(['c1', 'c3', 'c2']);
  });

  test('updateLocalProgressAndCounts stamps lastReadAt on the updated comic', () => {
    const sandbox = createSandbox({
      library: {
        '/comics': {
          publishers: {
            DC: {
              series: {
                Nightward: [
                  { id: 'c1', name: 'Nightward #1', progress: { lastReadPage: 0, totalPages: 20 }, lastReadAt: null }
                ]
              }
            }
          }
        }
      }
    });
    sandbox.debugLog = jest.fn();
    sandbox.state.getComicStatus = (c) => (c.progress.lastReadPage > 0 ? 'in-progress' : 'unread');

    new vm.Script(loadEsmAsCommonJs('public/js/sync/library-counts.js')).runInContext(sandbox);

    const before = Date.now();
    sandbox.updateLocalProgressAndCounts('c1', 5);
    const comic = sandbox.state.library['/comics'].publishers.DC.series.Nightward[0];
    expect(comic.progress.lastReadPage).toBe(5);
    expect(typeof comic.lastReadAt).toBe('number');
    expect(comic.lastReadAt).toBeGreaterThanOrEqual(before);
  });
});

describe('Server buildLibrary lastReadAt integration', () => {
  test('buildLibrary includes lastReadAt from user_comic_status.updatedAt', async () => {
    jest.resetModules();
    jest.doMock('../../../../server/db', () => ({
      dbGet: jest.fn().mockResolvedValue({ role: 'user' }),
      dbAll: jest.fn()
        .mockResolvedValueOnce([
          {
            id: 'c1',
            name: 'Nightward #1.cbz',
            path: '/comics/DC/Nightward/Nightward #1.cbz',
            publisher: 'DC',
            series: 'Nightward',
            metadata: '{}',
            userLastReadPage: 4,
            userTotalPages: 20,
            userProgressUpdatedAt: 1700000123456
          }
        ])
        .mockResolvedValueOnce([]),
      getReadingPrefMaps: jest.fn().mockResolvedValue({}),
      resolveReadingModes: jest.fn().mockReturnValue({ mangaMode: false, continuousMode: false }),
      checkComicAccess: jest.fn().mockResolvedValue(true)
    }));
    jest.doMock('../../../../server/config', () => ({
      getComicsDirectories: jest.fn().mockReturnValue(['/comics']),
      getLibraries: jest.fn().mockReturnValue([{ path: '/comics', hierarchyMode: 'metadata' }]),
      getConfig: jest.fn().mockReturnValue({}),
      getLibraryIdFromPath: jest.fn().mockReturnValue('lib1'),
      getAllowedFormats: jest.fn().mockReturnValue('cbz')
    }));
    jest.doMock('../../../../server/services/library-logos', () => ({ resolveLogo: jest.fn().mockResolvedValue({ logoFile: null, logoNeedsBackground: false }) }));
    jest.doMock('../../../../server/services/library-pages', () => ({ extractPageBuffer: jest.fn(), getComicPages: jest.fn() }));
    jest.doMock('../../../../server/services/library-metadata', () => ({ generateVirtualMetadata: jest.fn() }));
    jest.doMock('../../../../server/services/library-scan', () => ({ scanLibrary: jest.fn(), scheduleNextScan: jest.fn(), isScanning: jest.fn() }));

    const { buildLibrary } = require('../../../../server/services/library');
    const lib = await buildLibrary('user-1');
    const comic = lib.lib1.publishers.DC.series.Nightward[0];
    expect(comic.lastReadAt).toBe(1700000123456);
  });

  test('folders route includes lastReadAt from user_comic_status.updatedAt', async () => {
    jest.resetModules();
    const fs = require('fs');
    const os = require('os');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-folders-'));
    const cbzPath = path.join(tmpDir, 'Nightward #1.cbz');
    fs.writeFileSync(cbzPath, 'mock');

    try {
      let handler = null;
      const mockRouter = {
        get: (route, _mw, fn) => {
          if (route === '/api/v1/folders/:path(*)?') handler = fn;
        }
      };

      const dbAll = jest.fn().mockResolvedValueOnce([
        {
          id: 'c1',
          name: 'Nightward #1.cbz',
          path: cbzPath,
          thumbnailPath: null,
          publisher: 'DC',
          series: 'Nightward',
          dbTotalPages: 20,
          lastReadPage: 5,
          userTotalPages: 20,
          userProgressUpdatedAt: 1700000999000
        }
      ]);

      jest.doMock('../../../../server/config', () => ({
        getConfig: jest.fn().mockReturnValue({}),
        getLibraries: jest.fn().mockReturnValue([{ path: tmpDir, hierarchyMode: 'folder' }])
      }));
      jest.doMock('../../../../server/utils', () => ({
        isPathSafe: jest.fn().mockReturnValue(true)
      }));

      const registerFolderRoutes = require('../../../../server/routes/user/library/folders');
      registerFolderRoutes(mockRouter, {
        log: jest.fn(),
        dbAll,
        getComicsDirectories: () => [tmpDir],
        getLibraryIdFromPath: () => 'lib1',
        getAllowedFormats: () => 'cbz',
        resolvePath: (p) => p,
        generateVirtualMetadata: () => ({ Publisher: 'DC' }),
        checkComicAccess: jest.fn().mockResolvedValue(true),
        getReadingPrefMaps: jest.fn().mockResolvedValue({}),
        resolveReadingModes: jest.fn().mockReturnValue({ mangaMode: false, continuousMode: false }),
        requireAuth: (_req, _res, next) => next()
      });

      const encoded = Buffer.from(tmpDir, 'utf8').toString('base64');
      const res = {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
      };

      await handler({ params: { path: encoded }, user: { userId: 'u1', role: 'admin' } }, res);
      expect(res.body.ok).toBe(true);
      expect(res.body.comics).toHaveLength(1);
      expect(res.body.comics[0].lastReadAt).toBe(1700000999000);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('In Progress Sorting - Timestamp String & Folder/Progress Fallback Fixes', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="comic-list-container"></div>
      <div id="folder-list-container"></div>
    `;
  });

  test('sortInProgressComics parses ISO/date string lastReadAt timestamps instead of falling back to alphabetical', () => {
    const sandbox = createSandbox();
    new vm.Script(loadEsmAsCommonJs('public/js/library/render/in-progress-sort.js')).runInContext(sandbox);

    const comics = [
      { id: 'c1', name: 'Alpha #1', lastReadAt: '2026-12-10T10:00:00.000Z' },
      { id: 'c2', name: 'Zeta #1', lastReadAt: '2026-12-15T10:00:00.000Z' },
      { id: 'c3', name: 'Beta #1', lastReadAt: '2026-12-12T10:00:00.000Z' }
    ];

    const sorted = sandbox.sortInProgressComics(comics, 'last-read');
    expect(sorted.map((c) => c.id)).toEqual(['c2', 'c3', 'c1']);
  });

  test('renderFolderView enriches missing lastReadAt from comicIdMap so folder view sorts by last read', () => {
    const sandbox = createSandbox({ activeFilter: 'in-progress', inProgressSortOrder: 'last-read' });
    sandbox.clearElement = (el) => { el.innerHTML = ''; };
    sandbox.render = (el, content) => { el.innerHTML = String(content); };
    sandbox.html = (strings, ...vals) => strings.reduce((a, s, i) => a + s + (vals[i] ?? ''), '');
    sandbox.showView = jest.fn();
    sandbox.createEmptyMessage = (m) => m;
    sandbox.createLoadingMessage = (m) => m;
    sandbox.getRelativePath = () => '/';
    sandbox.comicListDiv = document.createElement('div');
    sandbox.comicAlphaFilter = document.createElement('div');
    sandbox.comicListTitleH2 = document.createElement('h2');
    sandbox.smartListContainer = document.createElement('div');
    sandbox.folderListDiv = document.createElement('div');
    sandbox.folderAlphaFilter = document.createElement('div');
    sandbox.folderTitleH2 = document.createElement('h2');
    sandbox.getComicStatus = () => 'in-progress';
    sandbox.state.getComicStatus = sandbox.getComicStatus;
    sandbox.updateFilterButtonCounts = jest.fn();
    sandbox.updateBreadcrumb = jest.fn();
    sandbox.Data = {};
    sandbox.SmartLists = {};
    sandbox.renderAlphaFilter = jest.fn();
    sandbox.syncSmartFilterButtons = jest.fn();
    sandbox.mountSmartFilterHostInto = jest.fn();
    sandbox.createComicCard = (comic) => {
      const div = document.createElement('div');
      div.dataset.comicId = comic.id;
      return div;
    };
    sandbox.createContinuityGapCard = () => document.createElement('div');
    sandbox.comicIdMap = new Map([
      ['c1', { id: 'c1', lastReadAt: 100 }],
      ['c2', { id: 'c2', lastReadAt: 500 }],
      ['c3', { id: 'c3', lastReadAt: 300 }]
    ]);
    sandbox.state.comicIdMap = sandbox.comicIdMap;

    new vm.Script(loadEsmAsCommonJs('public/js/library/render/in-progress-sort.js')).runInContext(sandbox);
    new vm.Script(loadEsmAsCommonJs('public/js/library/render/comics.js')).runInContext(sandbox);
    sandbox.state.renderComicCards = sandbox.renderComicCards;
    new vm.Script(`(function() {\n${loadEsmAsCommonJs('public/js/library/folder-viewer.js')}\n})();`).runInContext(sandbox);

    sandbox.renderFolderView({
      folders: [],
      comics: [
        { id: 'c1', name: 'Alpha #1', progress: { lastReadPage: 2, totalPages: 20 } },
        { id: 'c2', name: 'Zeta #1', progress: { lastReadPage: 2, totalPages: 20 } },
        { id: 'c3', name: 'Beta #1', progress: { lastReadPage: 2, totalPages: 20 } }
      ]
    });

    const renderedIds = Array.from(document.getElementById('folder-list-container').querySelectorAll('[data-comic-id]')).map(
      (el) => el.dataset.comicId
    );
    expect(renderedIds).toEqual(['c2', 'c3', 'c1']);
  });

  test('updateLibraryProgress stamps lastReadAt when progress is updated', () => {
    const sandbox = createSandbox({
      library: {
        '/comics': {
          publishers: {
            DC: {
              series: {
                Nightward: [
                  { id: 'c1', name: 'Nightward #1', progress: { lastReadPage: 0, totalPages: 20 }, lastReadAt: null }
                ]
              }
            }
          }
        }
      }
    });
    sandbox.debugLog = jest.fn();
    sandbox.applyDisplayInfoToComic = (c) => ({ displayTitle: c.name });
    sandbox.state.getComicStatus = (c) => (c.progress.lastReadPage > 0 ? 'in-progress' : 'unread');

    new vm.Script(loadEsmAsCommonJs('public/js/progress/library-sync.js')).runInContext(sandbox);

    const before = Date.now();
    sandbox.updateLibraryProgress('c1', 6, 20);
    const comic = sandbox.state.library['/comics'].publishers.DC.series.Nightward[0];
    expect(comic.progress.lastReadPage).toBe(6);
    expect(typeof comic.lastReadAt).toBe('number');
    expect(comic.lastReadAt).toBeGreaterThanOrEqual(before);
  });
});
