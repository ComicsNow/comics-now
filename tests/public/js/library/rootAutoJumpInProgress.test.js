/**
 * @jest-environment jsdom
 *
 * Startup lands on the In Progress filter. When exactly one server library has
 * in-progress comics, the Libraries screen is skipped and its publisher view
 * (ordered by last read) opens directly — device libraries do not count.
 * Two or more server libraries with in-progress comics keep the Libraries screen.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createSandbox({ activeFilter, deviceLibraryCount, library }) {
  const state = {
    activeFilter,
    deviceLibraryCount,
    library,
    configuredRootFolders: Object.keys(library),
    showView: jest.fn()
  };
  const sandbox = {
    window, document, Element: window.Element, console, setTimeout, clearTimeout,
    state,
    localStorage: window.localStorage,
    rootFolderListDiv: document.getElementById('root-folder-list'),
    rootFolderListContainer: document.getElementById('root-folder-list-container'),
    ICONS: { READ: '✓', DOWNLOAD: '↓' },
    getRelativePath: () => '/',
    getRootStatusCounts: root => root._counts,
    statusCountsMatchFilter: counts => (activeFilter === 'in-progress' ? counts.inProgress > 0 : true),
    updateFilterButtonCounts: jest.fn(),
    updateBreadcrumb: jest.fn(),
    makeCountChips: () => '',
    showFolderView: jest.fn(),
    showPublisherList: jest.fn(),
    syncSmartFilterButtons: jest.fn(),
    mountSmartFilterHostInto: jest.fn(),
    hideSmartFilterHost: jest.fn(),
    hideSortControls: jest.fn(),
    renderAlphaFilter: jest.fn(),
    applyFilterAndRender: jest.fn(),
    DeviceLibrary: null
  };
  sandbox.showView = state.showView;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const file = path.join(__dirname, '../../../../public/js/library/render/root-folders.js');
  const content = fs.readFileSync(file, 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+const\s+/g, 'var ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/export\s+async\s+function\s+/g, 'async function ')
    .replace(/^const\s+(clear|renderContent|safeHtml|safeRaw)\s*=/gm, 'var $1 =');
  vm.runInContext(content, sandbox);
  return sandbox;
}

const lib = inProgress => ({ _counts: { total: 5, unread: 5 - inProgress, inProgress, read: 0 }, publishers: { 'Mock Pub': { series: {} } } });

describe('root library auto-jump on In Progress', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root-folder-list" class="hidden"><div id="root-folder-list-container"></div></div>';
    window.localStorage.clear();
  });

  test('one server library + a device library: jumps to publisher view (device library ignored)', () => {
    const sb = createSandbox({ activeFilter: 'in-progress', deviceLibraryCount: 1, library: { 'mock-lib': lib(2) } });
    sb.showRootFolderList();
    expect(sb.showPublisherList).toHaveBeenCalledWith('mock-lib');
  });

  test('two server libraries with in-progress comics: shows the Libraries screen', () => {
    const sb = createSandbox({ activeFilter: 'in-progress', deviceLibraryCount: 1, library: { 'lib-a': lib(1), 'lib-b': lib(3) } });
    sb.showRootFolderList();
    expect(sb.showPublisherList).not.toHaveBeenCalled();
    expect(sb.state.showView).toHaveBeenCalledWith(sb.rootFolderListDiv);
  });

  test('two server libraries but only one in progress: jumps to that library', () => {
    const sb = createSandbox({ activeFilter: 'in-progress', deviceLibraryCount: 1, library: { 'lib-a': lib(0), 'lib-b': lib(3) } });
    sb.showRootFolderList();
    expect(sb.showPublisherList).toHaveBeenCalledWith('lib-b');
  });

  test('All filter keeps device libraries visible as a separate library', () => {
    const sb = createSandbox({ activeFilter: 'all', deviceLibraryCount: 1, library: { 'mock-lib': lib(2) } });
    sb.showRootFolderList();
    expect(sb.showPublisherList).not.toHaveBeenCalled();
  });

  test('explicit Libraries navigation (force) always shows the Libraries screen', () => {
    const sb = createSandbox({ activeFilter: 'in-progress', deviceLibraryCount: 1, library: { 'mock-lib': lib(2) } });
    sb.showRootFolderList({ force: true });
    expect(sb.showPublisherList).not.toHaveBeenCalled();
  });
});
