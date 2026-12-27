/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadModuleIntoSandbox(relPath, sandbox) {
  const fullPath = path.resolve(__dirname, relPath);
  const content = fs.readFileSync(fullPath, 'utf8');
  const cleanContent = content
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+const\s+/g, 'var ')
    .replace(/export\s+let\s+/g, 'var ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/export\s+async\s+function\s+/g, 'async function ')
    .replace(/export\s+\{[\s\S]*?\};?/g, '')
    .replace(/export\s+default\s+[\s\S]*?;?/g, '');
  vm.runInContext(cleanContent, sandbox);
}

function createBaseSandbox(online = true, extraState = {}) {
  let onLineStatus = online;
  Object.defineProperty(navigator, 'onLine', {
    get: () => onLineStatus,
    configurable: true
  });

  const state = {
    API_BASE_URL: 'http://localhost:3000',
    encodePath: (p) => p,
    ...extraState
  };

  const sandbox = {
    window,
    document,
    navigator,
    state,
    console,
    fetch: jest.fn(),
    URL,
    Image,
    Map,
    Set,
    AbortController: global.AbortController,
    setTimeout: global.setTimeout,
    clearTimeout: global.clearTimeout,
    setOnline(val) {
      onLineStatus = val;
    }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return sandbox;
}

describe('Offline Comic Viewer Fixes', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    jest.useRealTimers();
  });

  describe('1. renderPage() clears prior error banners on success', () => {
    it('viewer-server.js removes stale error banner when renderPage succeeds', async () => {
      document.body.innerHTML = `
        <div id="viewer-pages"><div class="text-center text-red-400">Failed to load page.</div></div>
        <div id="page-loader" class="hidden"></div>
      `;
      const viewerPagesDiv = document.getElementById('viewer-pages');
      const fakeImg = document.createElement('img');

      const sandbox = createBaseSandbox(false, {
        viewerPagesDiv,
        pageLoader: document.getElementById('page-loader'),
        currentPageIndex: 0,
        currentComic: { id: 'c1', mangaMode: false },
        getViewerPages: () => ['page1.jpg'],
        updateViewerPageCounter: jest.fn(),
        hidePageJumpInput: jest.fn(),
        updateNavigationButtons: jest.fn(),
        applyOrientationToElement: jest.fn(),
        applyViewerFitMode: jest.fn(),
        updateEndOfComicNavigation: jest.fn().mockResolvedValue(undefined)
      });
      sandbox.getPageUrl = jest.fn().mockResolvedValue('blob:page1');
      sandbox.loadOrGetPageImage = jest.fn().mockResolvedValue(fakeImg);
      sandbox.preloadPages = jest.fn();
      sandbox.prunePreloadedImages = jest.fn();
      sandbox.saveProgress = jest.fn();
      sandbox.executeNavigatePage = jest.fn();

      loadModuleIntoSandbox('../public/js/viewer/viewer-server.js', sandbox);
      const result = await sandbox.renderPage();

      expect(result).toBe(true);
      expect(viewerPagesDiv.querySelector('.text-red-400')).toBeNull();
      expect(viewerPagesDiv.querySelector('img.viewer-image')).toBe(fakeImg);
    });

    it('viewer-local.js removes stale error banner when renderPage succeeds', async () => {
      document.body.innerHTML = `
        <div id="viewer-pages"><div class="text-center text-red-400">Failed to load local page.</div></div>
        <div id="page-loader" class="hidden"></div>
      `;
      const viewerPagesDiv = document.getElementById('viewer-pages');

      const sandbox = createBaseSandbox(false, {
        viewerPagesDiv,
        pageLoader: document.getElementById('page-loader'),
        currentPageIndex: 0,
        currentComic: { id: 'local-1', mangaMode: false, pages: ['p1.jpg'] },
        getViewerPages: () => ['p1.jpg'],
        updateViewerPageCounter: jest.fn(),
        hidePageJumpInput: jest.fn(),
        updateNavigationButtons: jest.fn(),
        applyOrientationToElement: jest.fn(),
        applyViewerFitMode: jest.fn(),
        updateEndOfComicNavigation: jest.fn().mockResolvedValue(undefined),
        localComicFiles: {},
        pageUrlCache: new Map([['p1.jpg', 'blob:local-p1']])
      });

      sandbox.loadOrGetPageImage = jest.fn();
      sandbox.preloadPagesWith = jest.fn();
      sandbox.prunePreloadedImages = jest.fn();
      sandbox.openClientArchive = jest.fn();

      // Mock Image to immediately resolve onload/complete
      sandbox.Image = class MockImage {
        constructor() {
          const el = document.createElement('img');
          Object.defineProperty(el, 'complete', { value: true, configurable: true });
          return el;
        }
      };

      loadModuleIntoSandbox('../public/js/viewer/viewer-local.js', sandbox);
      const result = await sandbox.state.renderPage();

      expect(result).toBe(true);
      expect(viewerPagesDiv.querySelector('.text-red-400')).toBeNull();
      expect(viewerPagesDiv.querySelector('img.viewer-image')).not.toBeNull();
    });
  });

  describe('2. preloader.js fallback URL caching & prefetch guards', () => {
    it('does NOT cache fallback API URL when offline or when currentComicArchiveCache is active', async () => {
      const pageUrlCache = new Map();
      const sandbox = createBaseSandbox(false, {
        currentComic: { id: 'c1', path: '/comics/c1.cbz' },
        pageUrlCache,
        currentComicArchiveCache: null
      });
      loadModuleIntoSandbox('../public/js/viewer/server/preloader.js', sandbox);

      // Case A: offline
      const offlineUrl = await sandbox.getPageUrl('page1.jpg');
      expect(offlineUrl).toContain('/api/v1/comics/pages/image');
      expect(pageUrlCache.has('page1.jpg')).toBe(false);

      // Case B: online, but active archive cache exists (e.g. extraction returned null)
      sandbox.setOnline(true);
      sandbox.state.currentComicArchiveCache = {
        id: 'c1',
        failed: false,
        archive: { getPageBlob: jest.fn().mockResolvedValue(null) }
      };
      const archiveActiveUrl = await sandbox.getPageUrl('page2.jpg');
      expect(archiveActiveUrl).toContain('/api/v1/comics/pages/image');
      expect(pageUrlCache.has('page2.jpg')).toBe(false);

      // Case C: online and no active archive cache -> caches fallback URL
      sandbox.state.currentComicArchiveCache = null;
      const onlineUrl = await sandbox.getPageUrl('page3.jpg');
      expect(onlineUrl).toContain('/api/v1/comics/pages/image');
      expect(pageUrlCache.get('page3.jpg')).toBe(onlineUrl);
    });

    it('prefetchNextComicCover() returns early without fetching when offline', async () => {
      const sandbox = createBaseSandbox(false, {
        currentComic: { id: 'c1', path: '/comics/c1.cbz' },
        getNextComicInSeries: jest.fn().mockResolvedValue({ id: 'c2', path: '/comics/c2.cbz' })
      });
      loadModuleIntoSandbox('../public/js/viewer/server/preloader.js', sandbox);

      await sandbox.prefetchNextComicCover(8, new Array(10).fill('p.jpg'));
      expect(sandbox.state.getNextComicInSeries).not.toHaveBeenCalled();
      expect(sandbox.fetch).not.toHaveBeenCalled();
    });
  });

  describe('3. navigation.js saveProgress() offline behavior', () => {
    it('calls saveProgressToDB immediately and skips syncManager.updateProgress when offline', async () => {
      const saveProgressToDB = jest.fn().mockResolvedValue(undefined);
      const updateProgress = jest.fn().mockResolvedValue({ ok: true });
      const sandbox = createBaseSandbox(false, {
        currentComic: { id: 'c1', path: '/comics/c1.cbz', progress: { totalPages: 20, lastReadPage: 0 } },
        downloadedComicIds: new Set(['c1']),
        saveProgressToDB,
        syncManager: { updateProgress }
      });
      loadModuleIntoSandbox('../public/js/viewer/server/navigation.js', sandbox);

      await sandbox.saveProgress(5);

      expect(saveProgressToDB).toHaveBeenCalledTimes(1);
      expect(saveProgressToDB).toHaveBeenCalledWith('c1', 5, 20, '/comics/c1.cbz', {
        synced: false,
        skipSync: false
      });
      expect(updateProgress).not.toHaveBeenCalled();
    });

    it('calls saveProgressToDB before syncManager.updateProgress when online', async () => {
      const callOrder = [];
      const saveProgressToDB = jest.fn().mockImplementation(async () => {
        callOrder.push('db');
      });
      const updateProgress = jest.fn().mockImplementation(async () => {
        callOrder.push('sync');
        return { ok: true };
      });
      const sandbox = createBaseSandbox(true, {
        currentComic: { id: 'c1', path: '/comics/c1.cbz', progress: { totalPages: 20, lastReadPage: 0 } },
        downloadedComicIds: new Set(['c1']),
        saveProgressToDB,
        syncManager: { updateProgress }
      });
      loadModuleIntoSandbox('../public/js/viewer/server/navigation.js', sandbox);

      await sandbox.saveProgress(7);

      expect(callOrder[0]).toBe('db');
      expect(callOrder[1]).toBe('sync');
      expect(saveProgressToDB).toHaveBeenLastCalledWith('c1', 7, 20, '/comics/c1.cbz', {
        synced: true,
        skipSync: true
      });
    });
  });

  describe('4. end-navigation.js & end-story-arc.js offline guards & timeouts', () => {
    it('skips reading-list and story-arc network calls when offline while keeping local series nav', async () => {
      document.body.innerHTML = `
        <div id="end-of-comic-navigation" class="hidden">
          <button id="next-in-series-btn" class="hidden"></button>
          <button id="next-in-reading-list-btn" class="hidden"></button>
        </div>
        <div id="fullscreen-end-of-comic-navigation" class="hidden">
          <button id="fullscreen-next-in-series-btn" class="hidden"></button>
          <button id="fullscreen-next-in-reading-list-btn" class="hidden"></button>
        </div>
      `;

      const sandbox = createBaseSandbox(false, {
        currentPageIndex: 9,
        getPageCounterTotal: () => 10,
        currentComic: { id: 'c1', series: 'Test Series', metadata: { Number: '1' } },
        viewerReturnContext: { readingListId: 'rl-1' },
        getSeriesComics: jest.fn().mockResolvedValue([
          { id: 'c1', series: 'Test Series' },
          { id: 'c2', series: 'Test Series' }
        ]),
        ReadingLists: {
          getReadingLists: jest.fn(),
          getReadingListDetails: jest.fn()
        }
      });
      sandbox.escapeHtml = (s) => String(s ?? '');

      loadModuleIntoSandbox('../public/js/viewer/end-story-arc.js', sandbox);
      loadModuleIntoSandbox('../public/js/viewer/end-reading-list.js', sandbox);
      loadModuleIntoSandbox('../public/js/viewer/end-navigation.js', sandbox);

      const arcRes = await sandbox.getNextComicInStoryArc(sandbox.state.currentComic);
      expect(arcRes).toBeNull();
      expect(sandbox.fetch).not.toHaveBeenCalled();

      await sandbox.state.updateEndOfComicNavigation();
      expect(sandbox.state.ReadingLists.getReadingLists).not.toHaveBeenCalled();
      expect(sandbox.state.ReadingLists.getReadingListDetails).not.toHaveBeenCalled();
      expect(sandbox.fetch).not.toHaveBeenCalled();
      expect(document.getElementById('next-in-series-btn').classList.contains('hidden')).toBe(false);
    });

    it('aborts hung story-arc fetch with AbortController timeout', async () => {
      jest.useFakeTimers();
      const sandbox = createBaseSandbox(true);
      sandbox.escapeHtml = (s) => String(s ?? '');
      sandbox.fetch = jest.fn((url, opts) => new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => reject(new Error('Aborted')));
      }));

      loadModuleIntoSandbox('../public/js/viewer/end-story-arc.js', sandbox);

      const promise = sandbox.getNextComicInStoryArc({
        id: 'c1',
        series: 'Saga',
        metadata: { Number: '1' }
      });

      await jest.advanceTimersByTimeAsync(2000);
      const res = await promise;
      expect(res).toBeNull();
      expect(sandbox.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/story-arcs/continuity/lookup'),
        expect.objectContaining({ signal: expect.any(Object) })
      );
    });
  });
});
