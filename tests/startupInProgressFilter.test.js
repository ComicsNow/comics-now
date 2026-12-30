/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createStoreAndSandbox() {
  // Load real ComicsStore, createNavigationActions, createStateProxy, and calculator + navigation
  const loadEsmAsCommonJs = (relPath, extraGlobals = {}) => {
    const fullPath = path.resolve(__dirname, relPath);
    let content = fs.readFileSync(fullPath, 'utf8');
    content = content
      .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
      .replace(/export\s+class\s+/g, 'class ')
      .replace(/export\s+const\s+/g, 'const ')
      .replace(/export\s+let\s+/g, 'let ')
      .replace(/export\s+function\s+/g, 'function ')
      .replace(/export\s+async\s+function\s+/g, 'async function ')
      .replace(/export\s+\{[\s\S]*?\};?/g, '')
      .replace(/export\s+default\s+[\s\S]*?;?/g, '');
    return content;
  };

  const sandbox = {
    window: window,
    document: document,
    navigator: window.navigator,
    location: window.location,
    console: console,
    localStorage: window.localStorage,
    fetch: jest.fn(),
    requestAnimationFrame: (cb) => cb(),
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    AbortController: global.AbortController,
    URL: URL
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  // Load store modules
  const storeFiles = [
    '../public/js/store/bus.js',
    '../public/js/store/audit-trail.js',
    '../public/js/store/actions/viewer.js',
    '../public/js/store/actions/navigation.js',
    '../public/js/store/store.js',
    '../public/js/store/proxy.js',
    '../public/js/store/global.js'
  ];
  for (const f of storeFiles) {
    new vm.Script(loadEsmAsCommonJs(f)).runInContext(sandbox);
  }

  const initStoreCode = `
    const store = new ComicsStore({
      activeFilter: 'all',
      activeSmartFilter: null,
      activeAlphaFilter: 'All',
      seriesSortOrder: 'last-read',
      currentView: 'root',
      currentRootFolder: null,
      currentPublisher: null,
      currentSeries: null,
      currentFolderPath: null,
      library: {},
      _isAppInitializing: false,
      _isNavigatingFromRouter: false,
      _userSelectedFilter: false
    });
    const state = createStateProxy(store);
    const actions = store.actions;
    const canonicalGlobal = createGlobalProxy(state);
    const appGlobal = canonicalGlobal;
    globalThis.store = store;
    globalThis.state = state;
    globalThis.actions = actions;
    globalThis.appGlobal = appGlobal;
  `;
  new vm.Script(initStoreCode).runInContext(sandbox);

  // Load dom-utils (for getRelativePath, escapeHtml, etc.), calculator, navigation
  new vm.Script(loadEsmAsCommonJs('../public/js/core/dom-utils.js')).runInContext(sandbox);
  new vm.Script(loadEsmAsCommonJs('../public/js/library/status/calculator.js')).runInContext(sandbox);
  new vm.Script(loadEsmAsCommonJs('../public/js/library/render/series-sort.js').replace(/\bconst actionsRef\b/g, 'var actionsRef')).runInContext(sandbox);
  new vm.Script(loadEsmAsCommonJs('../public/js/library/navigation.js').replace(/\bconst actionsRef\b/g, 'var actionsRef')).runInContext(sandbox);

  return sandbox;
}

function renderFilterButtonsDom() {
  document.body.innerHTML = `
    <div id="filter-buttons">
      <button class="filter-btn pill-button active bg-purple-600 text-white" data-filter="all">All</button>
      <button class="filter-btn pill-button bg-gray-700 hover:bg-gray-600 text-white" data-filter="unread">Unread</button>
      <button class="filter-btn pill-button bg-gray-700 hover:bg-gray-600 text-white" data-filter="in-progress">In Progress</button>
      <button class="filter-btn pill-button bg-gray-700 hover:bg-gray-600 text-white" data-filter="read">Read</button>
    </div>
    <select id="series-sort-select">
      <option value="last-read" selected>Last Read (Newest first)</option>
      <option value="name">Name (A-Z)</option>
    </select>
    <div id="root-folder-list-container"></div>
  `;
}

describe('Startup In-Progress Filter', () => {
  let sandbox;

  beforeEach(() => {
    renderFilterButtonsDom();
    window.history.replaceState({}, '', '/');
    delete window.APP_CONFIG;
    sandbox = createStoreAndSandbox();
  });

  test('switches activeFilter to "in-progress" on startup when comics are in progress', () => {
    sandbox.state.library = {
      '/comics': {
        publishers: {
          DC: {
            series: {
              Nightward: [
                { id: 1, name: 'Nightward #1', progress: { totalPages: 24, lastReadPage: 10 } },
                { id: 2, name: 'Nightward #2', progress: { totalPages: 24, lastReadPage: 0 } }
              ]
            }
          }
        }
      }
    };

    const applied = sandbox.applyDefaultStartupFilter();

    expect(applied).toBe(true);
    expect(sandbox.store.get('activeFilter')).toBe('in-progress');
    expect(sandbox.state.activeFilter).toBe('in-progress');
    expect(sandbox.store.get('seriesSortOrder')).toBe('last-read');
    expect(document.getElementById('series-sort-select').value).toBe('last-read');

    const inProgressBtn = document.querySelector('.filter-btn[data-filter="in-progress"]');
    const allBtn = document.querySelector('.filter-btn[data-filter="all"]');
    expect(inProgressBtn.classList.contains('active')).toBe(true);
    expect(inProgressBtn.classList.contains('bg-purple-600')).toBe(true);
    expect(allBtn.classList.contains('active')).toBe(false);
    expect(allBtn.classList.contains('bg-purple-600')).toBe(false);
  });

  test('supports progressive/lazy-loaded library _counts with inProgress > 0', () => {
    sandbox.state.library = {
      '/comics': {
        publishers: {
          Marvel: {
            _counts: { total: 10, inProgress: 2, read: 3, unread: 5 },
            series: {}
          }
        }
      }
    };

    const applied = sandbox.applyDefaultStartupFilter();

    expect(applied).toBe(true);
    expect(sandbox.store.get('activeFilter')).toBe('in-progress');
  });

  test('keeps default "all" filter when no comics are in progress', () => {
    sandbox.state.library = {
      '/comics': {
        publishers: {
          DC: {
            series: {
              Nightward: [
                { id: 1, name: 'Nightward #1', progress: { totalPages: 24, lastReadPage: 0 } },
                { id: 2, name: 'Nightward #2', progress: { totalPages: 24, lastReadPage: 23 } }
              ]
            }
          }
        }
      }
    };

    const applied = sandbox.applyDefaultStartupFilter();

    expect(applied).toBe(false);
    expect(sandbox.store.get('activeFilter')).toBe('all');
    expect(document.querySelector('.filter-btn[data-filter="all"]').classList.contains('active')).toBe(true);
  });

  test('does not override explicit user filter selection', () => {
    sandbox.state.library = {
      '/comics': {
        publishers: {
          DC: {
            series: {
              Nightward: [
                { id: 1, name: 'Nightward #1', progress: { totalPages: 24, lastReadPage: 5 } }
              ]
            }
          }
        }
      }
    };

    // Simulate user clicking "Unread" or "All" filter button
    const unreadBtn = document.querySelector('.filter-btn[data-filter="unread"]');
    sandbox.handleFilterClick({ target: unreadBtn });
    expect(sandbox.store.get('activeFilter')).toBe('unread');

    const appliedAfterUnread = sandbox.applyDefaultStartupFilter();
    expect(appliedAfterUnread).toBe(false);
    expect(sandbox.store.get('activeFilter')).toBe('unread');

    // Simulate user clicking "All" (which calls goToInitialView)
    const allBtn = document.querySelector('.filter-btn[data-filter="all"]');
    sandbox.goToInitialView = jest.fn(() => {
      sandbox.actions.navigation.setFilter('status', 'all');
    });
    sandbox.handleFilterClick({ target: allBtn });
    expect(sandbox.store.get('activeFilter')).toBe('all');

    const appliedAfterAll = sandbox.applyDefaultStartupFilter();
    expect(appliedAfterAll).toBe(false);
    expect(sandbox.store.get('activeFilter')).toBe('all');
  });

  test('clicking In Progress filter resets seriesSortOrder and #series-sort-select to last-read', () => {
    sandbox.actions.navigation.setSeriesSortOrder('name');
    document.getElementById('series-sort-select').value = 'name';

    const inProgressBtn = document.querySelector('.filter-btn[data-filter="in-progress"]');
    sandbox.handleFilterClick({ target: inProgressBtn });

    expect(sandbox.store.get('activeFilter')).toBe('in-progress');
    expect(sandbox.store.get('seriesSortOrder')).toBe('last-read');
    expect(document.getElementById('series-sort-select').value).toBe('last-read');
  });

  test('does not override URL deep-link routes or query params', () => {
    sandbox.state.library = {
      '/comics': {
        publishers: {
          DC: {
            series: {
              Nightward: [
                { id: 1, name: 'Nightward #1', progress: { totalPages: 24, lastReadPage: 5 } }
              ]
            }
          }
        }
      }
    };

    window.history.replaceState({}, '', '/series/Nightward');
    expect(sandbox.applyDefaultStartupFilter()).toBe(false);
    expect(sandbox.store.get('activeFilter')).toBe('all');

    window.history.replaceState({}, '', '/?q=nightward');
    expect(sandbox.applyDefaultStartupFilter()).toBe(false);
    expect(sandbox.store.get('activeFilter')).toBe('all');
  });

  test('does not override when a smart filter is already active', () => {
    sandbox.state.library = {
      '/comics': {
        publishers: {
          DC: {
            series: {
              Nightward: [
                { id: 1, name: 'Nightward #1', progress: { totalPages: 24, lastReadPage: 5 } }
              ]
            }
          }
        }
      }
    };

    sandbox.actions.navigation.setFilter('smart', 'latest');
    expect(sandbox.applyDefaultStartupFilter()).toBe(false);
    expect(sandbox.store.get('activeFilter')).toBe('all');
  });

  test('initializeApp sets activeFilter to "in-progress" before router.navigate on root "/"', async () => {
    const loadEsm = (relPath) => {
      const fullPath = path.resolve(__dirname, relPath);
      return fs.readFileSync(fullPath, 'utf8')
        .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
        .replace(/export\s+class\s+/g, 'class ')
        .replace(/export\s+const\s+/g, 'const ')
        .replace(/export\s+let\s+/g, 'let ')
        .replace(/export\s+function\s+/g, 'function ')
        .replace(/export\s+async\s+function\s+/g, 'async function ')
        .replace(/export\s+\{[\s\S]*?\};?/g, '')
        .replace(/export\s+default\s+[\s\S]*?;?/g, '');
    };

    sandbox.isAppOnline = () => true;
    sandbox.checkServerConnectivity = jest.fn(async () => true);
    sandbox.applyDisplayInfoToLibrary = jest.fn();
    sandbox.location = window.location;
    sandbox.fetch = jest.fn(async () => ({ ok: false }));

    new vm.Script(loadEsm('../public/js/app/bootstrap.js').replace('const appGlobal =', 'const _unusedAppGlobal =')).runInContext(sandbox);
    new vm.Script(loadEsm('../public/js/app/library-loader.js')).runInContext(sandbox);

    const navigatedWithFilter = [];
    sandbox.appGlobal.router = {
      navigate: jest.fn(() => {
        navigatedWithFilter.push(sandbox.state.activeFilter);
      })
    };
    sandbox.appGlobal.fetchLibraryFull = jest.fn(async () => {
      sandbox.state.library = {
        '/comics': {
          publishers: {
            DC: {
              series: {
                Nightward: [
                  { id: 1, name: 'Nightward #1', progress: { totalPages: 20, lastReadPage: 4 } }
                ]
              }
            }
          }
        }
      };
    });

    await sandbox.initializeApp();

    expect(navigatedWithFilter).toEqual(['in-progress']);
    expect(sandbox.store.get('activeFilter')).toBe('in-progress');
    expect(sandbox.state._isAppInitializing).toBe(false);
  });

  test('initializeApp preserves "all" filter on deep-link "/series/Nightward" even when in-progress comics exist', async () => {
    const loadEsm = (relPath) => {
      const fullPath = path.resolve(__dirname, relPath);
      return fs.readFileSync(fullPath, 'utf8')
        .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
        .replace(/export\s+class\s+/g, 'class ')
        .replace(/export\s+const\s+/g, 'const ')
        .replace(/export\s+let\s+/g, 'let ')
        .replace(/export\s+function\s+/g, 'function ')
        .replace(/export\s+async\s+function\s+/g, 'async function ')
        .replace(/export\s+\{[\s\S]*?\};?/g, '')
        .replace(/export\s+default\s+[\s\S]*?;?/g, '');
    };

    window.history.replaceState({}, '', '/series/Nightward');
    sandbox.isAppOnline = () => true;
    sandbox.checkServerConnectivity = jest.fn(async () => true);
    sandbox.applyDisplayInfoToLibrary = jest.fn();
    sandbox.location = window.location;
    sandbox.fetch = jest.fn(async () => ({ ok: false }));

    new vm.Script(loadEsm('../public/js/app/bootstrap.js').replace('const appGlobal =', 'const _unusedAppGlobal =')).runInContext(sandbox);
    new vm.Script(loadEsm('../public/js/app/library-loader.js')).runInContext(sandbox);

    const navigatedWithFilter = [];
    sandbox.appGlobal.router = {
      navigate: jest.fn(() => {
        navigatedWithFilter.push(sandbox.state.activeFilter);
      })
    };
    sandbox.appGlobal.fetchLibraryFull = jest.fn(async () => {
      sandbox.state.library = {
        '/comics': {
          publishers: {
            DC: {
              series: {
                Nightward: [
                  { id: 1, name: 'Nightward #1', progress: { totalPages: 20, lastReadPage: 4 } }
                ]
              }
            }
          }
        }
      };
    });

    await sandbox.initializeApp();

    expect(navigatedWithFilter).toEqual(['all']);
    expect(sandbox.store.get('activeFilter')).toBe('all');
  });
});
