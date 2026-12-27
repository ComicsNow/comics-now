const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadCinemaPan(sandbox) {
  const fullPath = path.resolve(__dirname, '../../../../public/js/viewer/fullscreen/cinema-pan.js');
  const content = fs.readFileSync(fullPath, 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+function\s+([a-zA-Z0-9_$]+)/g, 'globalThis.$1 = function $1')
    .replace(/export\s+const\s+([a-zA-Z0-9_$]+)\s*=/g, 'globalThis.$1 =')
    .replace(/export\s+let\s+([a-zA-Z0-9_$]+)\s*=/g, 'globalThis.$1 =')
    .replace(/export\s+\{[\s\S]*?\};?/g, '');

  new vm.Script(content).runInContext(sandbox);
}

describe('cinema-pan.js', () => {
  let sandbox;
  let state;
  let viewer;
  let image;
  let rafQueue;

  beforeEach(() => {
    rafQueue = [];
    viewer = {
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); }
      },
      clientHeight: 1000,
      clientWidth: 800
    };
    image = {
      naturalWidth: 2000,
      naturalHeight: 1000,
      complete: true,
      currentSrc: '/api/v1/comics/1/page/5',
      src: '/api/v1/comics/1/page/5',
      style: {},
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); }
      }
    };
    state = {
      fullscreenViewer: viewer,
      fullscreenImage: image,
      currentComic: { id: 1, mangaMode: false },
      einkMode: 'none',
      triggerEinkFlash: jest.fn(),
      applyFullscreenFitMode: jest.fn()
    };
    sandbox = {
      state,
      global: state,
      canonicalGlobal: state,
      window: {
        requestAnimationFrame: (fn) => {
          rafQueue.push(fn);
          return rafQueue.length;
        },
        cancelAnimationFrame: jest.fn(),
        innerHeight: 1000,
        innerWidth: 800
      },
      document: {
        body: {
          classList: {
            _set: new Set(),
            add(c) { this._set.add(c); },
            contains(c) { return this._set.has(c); }
          }
        },
        getElementById: () => null
      },
      performance: { now: () => 0 },
      setTimeout,
      clearTimeout,
      console: { log: () => {}, warn: () => {}, error: () => {} }
    };
    sandbox.globalThis = sandbox;
    sandbox.requestAnimationFrame = sandbox.window.requestAnimationFrame;
    sandbox.cancelAnimationFrame = sandbox.window.cancelAnimationFrame;
    vm.createContext(sandbox);
    loadCinemaPan(sandbox);
  });

  test('auto-triggers cinema pan only once per spread src even after navigating away or resetting', () => {
    sandbox.checkSpreadCinemaStatus({ autoPan: true });
    expect(sandbox.isCinemaPanningActive()).toBe(true);

    sandbox.stopCinemaPan();
    expect(sandbox.isCinemaPanningActive()).toBe(false);

    // Navigate to another page
    image.currentSrc = '/api/v1/comics/1/page/6';
    image.src = '/api/v1/comics/1/page/6';
    image.naturalWidth = 800;
    image.naturalHeight = 1200;
    sandbox.checkSpreadCinemaStatus({ autoPan: true });
    expect(sandbox.isCinemaPanningActive()).toBe(false);

    // Navigate back to the spread page -> should NOT auto-pan again
    image.currentSrc = '/api/v1/comics/1/page/5';
    image.src = '/api/v1/comics/1/page/5';
    image.naturalWidth = 2000;
    image.naturalHeight = 1000;
    sandbox.checkSpreadCinemaStatus({ autoPan: true });
    expect(sandbox.isCinemaPanningActive()).toBe(false);

    // Even after resetCinemaStatus (close/reopen), should NOT auto-pan again
    sandbox.resetCinemaStatus();
    sandbox.checkSpreadCinemaStatus({ autoPan: true });
    expect(sandbox.isCinemaPanningActive()).toBe(false);

    // Manual button press (toggleCinemaPan) SHOULD still start cinema pan
    sandbox.toggleCinemaPan();
    expect(sandbox.isCinemaPanningActive()).toBe(true);
  });

  test('triggers e-ink full refresh (triggerEinkFlash) when cinema pan stops on e-ink devices', () => {
    state.einkMode = 'monochrome';
    sandbox.checkSpreadCinemaStatus({ autoPan: true });
    expect(sandbox.isCinemaPanningActive()).toBe(true);
    expect(state.triggerEinkFlash).not.toHaveBeenCalled();

    sandbox.stopCinemaPan();
    expect(sandbox.isCinemaPanningActive()).toBe(false);
    expect(state.triggerEinkFlash).toHaveBeenCalledTimes(1);

    // Calling stopCinemaPan when not panning should not trigger extra flashes
    sandbox.stopCinemaPan();
    expect(state.triggerEinkFlash).toHaveBeenCalledTimes(1);
  });

  test('does not trigger e-ink refresh when not on an e-ink device', () => {
    state.einkMode = 'none';
    sandbox.checkSpreadCinemaStatus({ autoPan: true });
    expect(sandbox.isCinemaPanningActive()).toBe(true);

    sandbox.stopCinemaPan();
    expect(state.triggerEinkFlash).not.toHaveBeenCalled();
  });

  describe('timed stops in e-ink mode', () => {
    const HOLD_MS = 2000;

    beforeEach(() => {
      jest.useFakeTimers();
      sandbox.setTimeout = setTimeout;
      sandbox.clearTimeout = clearTimeout;
      state.einkMode = 'color';
    });

    afterEach(() => jest.useRealTimers());

    const positionsUntilEnd = () => {
      const seen = [];
      while (sandbox.isCinemaPanningActive() && seen.length < 20) {
        seen.push(parseInt(image.style.transform.match(/translate3d\((-?\d+)px/)[1], 10));
        jest.advanceTimersByTime(HOLD_MS);
      }
      return seen;
    };

    test('holds three still positions without animation frames, then refreshes once', () => {
      sandbox.startCinemaPan();
      jest.advanceTimersByTime(HOLD_MS - 1);
      expect(image.style.transform).toBe('translate3d(0px, 0, 0)');
      jest.advanceTimersByTime(1);
      expect(image.style.transform).toBe('translate3d(-600px, 0, 0)');
      expect(state.triggerEinkFlash).not.toHaveBeenCalled();
      expect(positionsUntilEnd()).toEqual([-600, -1200]);
      expect(rafQueue).toHaveLength(0);
      expect(state.triggerEinkFlash).toHaveBeenCalledTimes(1);
    });

    test('goes right to left for manga', () => {
      state.currentComic.mangaMode = true;
      sandbox.startCinemaPan();
      expect(positionsUntilEnd()).toEqual([-1200, -600, 0]);
    });

    test('adds stops on a narrow screen so neighbouring stops always overlap', () => {
      viewer.clientWidth = 500;
      sandbox.startCinemaPan();
      const seen = positionsUntilEnd();
      expect(seen.length).toBeGreaterThan(3);
      expect(seen[seen.length - 1]).toBe(-1500);
      for (let i = 1; i < seen.length; i++) {
        expect(seen[i - 1] - seen[i]).toBeLessThanOrEqual(500 * 0.75);
      }
    });

    test('stopping early cancels the remaining stops', () => {
      sandbox.startCinemaPan();
      sandbox.stopCinemaPan();
      expect(jest.getTimerCount()).toBe(0);
      expect(image.style.transform).toBe('');
    });

    test('keeps the smooth slide when e-ink mode is off', () => {
      state.einkMode = 'none';
      sandbox.startCinemaPan();
      expect(rafQueue).toHaveLength(1);
    });
  });
});
