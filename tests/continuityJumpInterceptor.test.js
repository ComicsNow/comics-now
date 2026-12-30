/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('Continuity Jump Interceptor', () => {
  let sandbox;

  beforeEach(() => {
    document.body.innerHTML = '';

    const state = {
      API_BASE_URL: 'http://localhost:3000'
    };

    sandbox = {
      window,
      document,
      console,
      state,
      localStorage: {
        _store: {},
        getItem(k) { return this._store[k] || null; },
        setItem(k, v) { this._store[k] = String(v); },
        removeItem(k) { delete this._store[k]; }
      },
      escapeHtml: str => String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])),
      fetch: jest.fn().mockImplementation((url) => {
        if (url.includes('/api/v1/comics/104/continuity')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({
              ok: true,
              hasArc: true,
              arcTitle: 'Quiet Feud',
              position: 4,
              earlierUnread: [
                { id: 101, name: 'Quiet Feud #1', position: 1 },
                { id: 102, name: 'Front Line #1', position: 2 }
              ]
            })
          });
        }
        if (url.includes('/api/v1/comics/101/continuity')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({
              ok: true,
              hasArc: true,
              arcTitle: 'Quiet Feud',
              position: 1,
              earlierUnread: []
            })
          });
        }
        return Promise.resolve({ ok: false });
      })
    };

    vm.createContext(sandbox);

    const filePath = path.resolve(__dirname, '../public/js/viewer/continuity-check.js');
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf8')
        .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?/gm, '')
        .replace(/export\s+async\s+function\s+/g, 'async function ')
        .replace(/export\s+function\s+/g, 'function ')
        .replace(/export\s+const\s+/g, 'const ');
      vm.runInContext(content, sandbox);
    }
  });

  test('calls onProceed directly if no earlier unread issues exist in arc', async () => {
    const onProceed = jest.fn();
    const onReadOldest = jest.fn();

    const comic = { id: 101, name: 'Quiet Feud #1' };
    await sandbox.checkContinuityBeforeRead(comic, onProceed, onReadOldest);

    expect(onProceed).toHaveBeenCalled();
    expect(onReadOldest).not.toHaveBeenCalled();
    expect(document.getElementById('continuity-check-modal')).toBeNull();
  });

  test('shows continuity check dialog when earlier unread issues exist in arc', async () => {
    const onProceed = jest.fn();
    const onReadOldest = jest.fn();

    const comic = { id: 104, name: 'Quiet Feud #4' };
    await sandbox.checkContinuityBeforeRead(comic, onProceed, onReadOldest);

    const modal = document.getElementById('continuity-check-modal');
    expect(modal).not.toBeNull();
    expect(modal.classList.contains('hidden')).toBe(false);
    expect(modal.textContent).toContain('Continuity Check');
    expect(modal.textContent).toContain('Quiet Feud');
    expect(modal.textContent).toContain('2 earlier issues');

    // Clicking read oldest button calls onReadOldest with the oldest unread comic
    const oldestBtn = modal.querySelector('#continuity-read-oldest-btn');
    expect(oldestBtn).not.toBeNull();
    oldestBtn.click();

    expect(onReadOldest).toHaveBeenCalledWith(expect.objectContaining({ id: 101, name: 'Quiet Feud #1' }));
  });

  test('clicking proceed button calls onProceed', async () => {
    const onProceed = jest.fn();
    const onReadOldest = jest.fn();

    const comic = { id: 104, name: 'Quiet Feud #4' };
    await sandbox.checkContinuityBeforeRead(comic, onProceed, onReadOldest);

    const modal = document.getElementById('continuity-check-modal');
    const proceedBtn = modal.querySelector('#continuity-proceed-btn');
    expect(proceedBtn).not.toBeNull();
    proceedBtn.click();

    expect(onProceed).toHaveBeenCalled();
  });

  test('bypasses continuity check if bypass preference is stored in localStorage', async () => {
    sandbox.localStorage.setItem('continuity-bypass:Quiet Feud', 'true');

    const onProceed = jest.fn();
    const onReadOldest = jest.fn();

    const comic = { id: 104, name: 'Quiet Feud #4' };
    await sandbox.checkContinuityBeforeRead(comic, onProceed, onReadOldest);

    expect(onProceed).toHaveBeenCalled();
    const modal = document.getElementById('continuity-check-modal');
    if (modal) {
      expect(modal.classList.contains('hidden')).toBe(true);
    }
  });

  test('skips continuity fetch and calls onProceed immediately when navigator.onLine is false', async () => {
    sandbox.navigator = { onLine: false };
    const onProceed = jest.fn();
    const onReadOldest = jest.fn();

    await sandbox.checkContinuityBeforeRead({ id: 104, name: 'Quiet Feud #4' }, onProceed, onReadOldest);

    expect(sandbox.fetch).not.toHaveBeenCalled();
    expect(onProceed).toHaveBeenCalledTimes(1);
    expect(onReadOldest).not.toHaveBeenCalled();
  });

  test('skips continuity fetch when window.ComicsNow.isOffline is true or isOnline() returns false', async () => {
    const onProceed = jest.fn();
    window.ComicsNow = { isOffline: true };
    try {
      await sandbox.checkContinuityBeforeRead({ id: 104, name: 'Quiet Feud #4' }, onProceed);
      expect(sandbox.fetch).not.toHaveBeenCalled();
      expect(onProceed).toHaveBeenCalledTimes(1);

      window.ComicsNow = { isOnline: () => false };
      await sandbox.checkContinuityBeforeRead({ id: 104, name: 'Quiet Feud #4' }, onProceed);
      expect(sandbox.fetch).not.toHaveBeenCalled();
      expect(onProceed).toHaveBeenCalledTimes(2);
    } finally {
      delete window.ComicsNow;
    }
  });

  test('aborts hanging continuity fetch after timeout and calls onProceed', async () => {
    jest.useFakeTimers();
    try {
      sandbox.AbortController = AbortController;
      sandbox.setTimeout = setTimeout;
      sandbox.clearTimeout = clearTimeout;
      sandbox.navigator = { onLine: true };
      sandbox.fetch = jest.fn().mockImplementation((_url, opts) => new Promise((_resolve, reject) => {
        if (opts && opts.signal) {
          opts.signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }
      }));

      const onProceed = jest.fn();
      const promise = sandbox.checkContinuityBeforeRead({ id: 104, name: 'Quiet Feud #4' }, onProceed);

      jest.advanceTimersByTime(2000);
      await promise;

      expect(sandbox.fetch).toHaveBeenCalledWith(
        'http://localhost:3000/api/v1/comics/104/continuity',
        expect.objectContaining({ signal: expect.any(Object) })
      );
      expect(onProceed).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
