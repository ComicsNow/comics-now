const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadEsmInSandbox(relPath, sandbox) {
  const fullPath = path.resolve(__dirname, '../../../..', relPath);
  const content = fs.readFileSync(fullPath, 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+\*\s+from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+class\s+([a-zA-Z0-9_$]+)/g, 'globalThis.$1 = class $1')
    .replace(/export\s+function\s+([a-zA-Z0-9_$]+)/g, 'globalThis.$1 = function $1')
    .replace(/export\s+async\s+function\s+([a-zA-Z0-9_$]+)/g, 'globalThis.$1 = async function $1')
    .replace(/export\s+const\s+([a-zA-Z0-9_$]+)\s*=/g, 'globalThis.$1 =')
    .replace(/export\s+let\s+([a-zA-Z0-9_$]+)\s*=/g, 'globalThis.$1 =')
    .replace(/\bconst\s+/g, 'var ')
    .replace(/\blet\s+/g, 'var ')
    .replace(/export\s+\{[\s\S]*?\};?/g, '')
    .replace(/export\s+default\s+[\s\S]*?;?/g, '');

  new vm.Script(content).runInContext(sandbox);
}

describe('Library data loading & filter count deduplication', () => {
  test('tryProgressiveLoading and fetchLibraryFromServer do not call /api/v1/comics/structure', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({})
    }));
    const state = {
      API_BASE_URL: '',
      library: {},
      currentView: 'root'
    };
    const sandbox = {
      state,
      appGlobal: state,
      window: { API_BASE_URL: '' },
      document: {
        getElementById: () => null,
        querySelectorAll: () => []
      },
      fetch: fetchMock,
      debugLog: () => {},
      console: { log: () => {}, warn: () => {}, error: () => {} },
      requestAnimationFrame: (cb) => cb(),
      setTimeout: (cb) => cb()
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);

    loadEsmInSandbox('public/js/library/data.js', sandbox);
    loadEsmInSandbox('public/js/app/library-loader.js', sandbox);

    const usedProgressive = await sandbox.tryProgressiveLoading();
    expect(usedProgressive).toBe(false);
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/comics/structure'));

    fetchMock.mockClear();
    await sandbox.fetchLibraryFromServer();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/comics');
  });

  test('handleFilterClick calls updateFilterButtonCounts only once per filter switch', () => {
    const updateFilterButtonCounts = jest.fn();
    const state = {
      activeFilter: 'all',
      activeSmartFilter: null,
      currentView: 'root',
      library: {},
      configuredRootFolders: [],
      updateFilterButtonCounts
    };
    const filterBtn = {
      dataset: { filter: 'in-progress' },
      classList: { add: () => {}, remove: () => {} }
    };
    const sandbox = {
      state,
      global: state,
      canonicalGlobal: state,
      actions: {
        navigation: {
          setFilter: (type, val) => {
            if (type === 'status') state.activeFilter = val;
            if (type === 'smart') state.activeSmartFilter = val;
          },
          setView: (view) => { state.currentView = view; }
        }
      },
      window: {},
      document: {
        getElementById: () => null,
        querySelectorAll: () => [filterBtn],
        createElement: () => ({ className: '', innerHTML: '', appendChild: () => {} })
      },
      getRelativePath: () => '/',
      getLibraryStatusCounts: () => ({ inProgress: 1, read: 0, unread: 0 }),
      syncSmartFilterButtons: () => {},
      mountSmartFilterHostInto: () => {},
      syncContextualSmartFilters: () => {},
      renderSmartFilterSection: () => {},
      updateBreadcrumb: () => {},
      renderContent: () => {},
      clear: () => {},
      html: (s, ...v) => s.join(''),
      raw: (v) => ({ __isRawHtml: true, html: v }),
      showView: () => {},
      rootFolderListDiv: { innerHTML: '', classList: { add: () => {}, remove: () => {} }, appendChild: () => {} },
      rootFolderListContainer: { innerHTML: '', classList: { add: () => {}, remove: () => {} }, appendChild: () => {} },
      showLoadingMessage: () => {},
      createEmptyMessage: () => '',
      console: { log: () => {}, warn: () => {}, error: () => {} }
    };
    sandbox.globalThis = sandbox;
    sandbox.window = state;
    vm.createContext(sandbox);

    loadEsmInSandbox('public/js/library/render/root-folders.js', sandbox);
    state.showRootFolderList = sandbox.showRootFolderList;
    loadEsmInSandbox('public/js/library/alpha-list.js', sandbox);
    state.applyFilterAndRender = sandbox.applyFilterAndRender;
    loadEsmInSandbox('public/js/library/navigation.js', sandbox);

    sandbox.handleFilterClick({
      target: {
        closest: () => filterBtn
      }
    });

    expect(updateFilterButtonCounts).toHaveBeenCalledTimes(1);
  });
});
