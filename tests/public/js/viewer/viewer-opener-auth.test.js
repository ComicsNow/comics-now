/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { TextEncoder } = require('util');

function createAuthOpenerSandbox({ fetchImpl, onLine = true, authEnabled = true } = {}) {
  const viewerPagesDiv = document.createElement('div');
  viewerPagesDiv.id = 'viewer-pages';
  document.body.appendChild(viewerPagesDiv);

  const state = {
    API_BASE_URL: '/comics-example-host',
    APP_CONFIG: { baseUrl: '/comics-example-host', authEnabled },
    viewerPagesDiv,
    pageUrlCache: new Map(),
    preloadedImages: new Map(),
    inFlightPageLoads: new Map(),
    initServerViewer: jest.fn(),
    renderPage: jest.fn().mockResolvedValue(true),
    preloadPages: jest.fn(),
    updateViewerBreadcrumbs: jest.fn(),
    setLibraryControlsVisibility: jest.fn(),
    updateViewerPageCounter: jest.fn(),
    loadOfflineComicPages: jest.fn().mockResolvedValue([]),
    normalizePagesResponse: jest.fn((d) => d.pages || [])
  };

  const reloadMock = jest.fn();
  const storageMap = new Map();
  const mockSessionStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v))
  };

  const domUtilsPath = path.resolve(__dirname, '../../../../public/js/core/dom-utils.js');
  const domUtilsCode = fs.readFileSync(domUtilsPath, 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+function\s+/g, 'function ');

  const sandbox = {
    window: null,
    document,
    navigator: { onLine },
    sessionStorage: mockSessionStorage,
    state,
    canonicalGlobal: state,
    CSS_CLASSES: {},
    ICONS: {},
    render: (el, content) => {
      if (el) el.innerHTML = typeof content === 'object' && content.html ? content.html : String(content ?? '');
    },
    raw: (v) => v,
    updateViewerBreadcrumbs: state.updateViewerBreadcrumbs,
    setLibraryControlsVisibility: state.setLibraryControlsVisibility,
    loadOfflineComicPages: state.loadOfflineComicPages,
    normalizePagesResponse: state.normalizePagesResponse,
    console,
    fetch: fetchImpl || jest.fn(),
    location: { reload: reloadMock },
    TextEncoder,
    btoa,
    encodeURIComponent,
    URL: { createObjectURL: jest.fn(), revokeObjectURL: jest.fn() },
    setTimeout,
    clearTimeout
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.window.location = sandbox.location;
  vm.createContext(sandbox);

  vm.runInContext(domUtilsCode, sandbox);

  const fullPath = path.resolve(__dirname, '../../../../public/js/viewer/nav/viewer-opener.js');
  const content = fs.readFileSync(fullPath, 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+const\s+/g, 'const ')
    .replace(/export\s+let\s+/g, 'let ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/export\s+async\s+function\s+/g, 'async function ')
    .replace(/const\s+global\s*=/g, 'var global =')
    .replace(/export\s+\{[\s\S]*?\};?/g, '')
    .replace(/export\s+default\s+/g, '');
  vm.runInContext(content, sandbox);

  return { sandbox, state, viewerPagesDiv, reloadMock };
}

describe('viewer-opener.js Cloudflare auth & encodePath handling', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('uses imported encodePath rather than broken btoa(encodeURIComponent) when global.encodePath is absent', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ pages: ['page1.jpg'] })
    });
    const { sandbox } = createAuthOpenerSandbox({ fetchImpl: fetchMock });

    await sandbox.openComicViewer({
      id: 'c1',
      name: 'Issue 1',
      path: 'lib_0/DC Comics/Batman #1.cbz'
    });

    const requestedUrl = fetchMock.mock.calls[0][0];
    const encodedParam = new URL(`http://localhost${requestedUrl}`).searchParams.get('path');
    expect(Buffer.from(encodedParam, 'base64').toString('utf8')).toBe('lib_0/DC Comics/Batman #1.cbz');
  });

  it('detects 401 session expiry, shows sign-in reload message, and triggers guarded reload', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Invalid authentication token' })
    });
    const { sandbox, viewerPagesDiv, reloadMock } = createAuthOpenerSandbox({ fetchImpl: fetchMock });

    await sandbox.openComicViewer({
      id: 'c2',
      name: 'Issue 2',
      path: 'lib_0/DC Comics/Batman #2.cbz'
    });

    expect(viewerPagesDiv.textContent).toMatch(/session expired/i);
    expect(viewerPagesDiv.textContent).not.toBe('Failed to load pages.');
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });
});
