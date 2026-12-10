/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('Fullscreen hardware volume button page navigation', () => {
  let sandbox;
  let state;

  function loadLifecycleInSandbox() {
    const fullPath = path.resolve(__dirname, '../public/js/viewer/fullscreen/lifecycle.js');
    const code = fs.readFileSync(fullPath, 'utf-8');
    const cleanContent = code
      .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
      .replace(/export\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?/g, '')
      .replace(/export\s+const\s+/g, 'var ')
      .replace(/export\s+let\s+/g, 'var ')
      .replace(/export\s+async\s+function\s+/g, 'async function ')
      .replace(/export\s+function\s+/g, 'function ')
      .replace(/\bconst\s+/g, 'var ')
      .replace(/\blet\s+/g, 'var ')
      .replace(/export\s+\{[\s\S]*?\};?/g, '')
      .replace(/export\s+default\s+[^;]+;?/g, '');
    new vm.Script(cleanContent).runInContext(sandbox);
  }

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="fullscreen-viewer" class="fullscreen-viewer hidden" style="display: none;">
        <img id="fullscreen-image" src="test.jpg" />
        <input id="fullscreen-page-jump-input" type="number" />
      </div>
    `;

    state = {
      fullscreenViewer: document.getElementById('fullscreen-viewer'),
      fullscreenImage: document.getElementById('fullscreen-image'),
      fullscreenPageJumpInput: document.getElementById('fullscreen-page-jump-input'),
      currentPageIndex: 2,
      navigatePage: jest.fn(),
      setupControlsAutohide: jest.fn()
    };

    sandbox = {
      window,
      document,
      state,
      console: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
      setupControlsAutohide: jest.fn(),
      showFullscreenPageJumpInput: jest.fn(),
      hideFullscreenPageJumpInput: jest.fn(),
      commitFullscreenPageJump: jest.fn(),
      stopCinemaPan: jest.fn(),
      checkSpreadCinemaStatus: jest.fn(),
      toggleCinemaPan: jest.fn(),
      resetCinemaStatus: jest.fn(),
      handlePageStatusForCinema: jest.fn(),
      cleanupPanPointer: jest.fn()
    };
    vm.createContext(sandbox);
    loadLifecycleInSandbox();
    sandbox.initFullscreenNavigation();
  });

  afterEach(() => {
    if (document._fullscreenVolumeKeyListener) {
      document.removeEventListener('keydown', document._fullscreenVolumeKeyListener);
      delete document._fullscreenVolumeKeyListener;
    }
  });

  test('VolumeDown navigates to the next page (+1) when in fullscreen mode', () => {
    const viewer = document.getElementById('fullscreen-viewer');
    viewer.classList.remove('hidden');
    viewer.style.display = '';

    const event = new KeyboardEvent('keydown', { key: 'VolumeDown', cancelable: true });
    document.dispatchEvent(event);

    expect(state.navigatePage).toHaveBeenCalledTimes(1);
    expect(state.navigatePage).toHaveBeenCalledWith(1);
    expect(event.defaultPrevented).toBe(true);
  });

  test('VolumeUp navigates to the previous page (-1) when in fullscreen mode', () => {
    const viewer = document.getElementById('fullscreen-viewer');
    viewer.classList.remove('hidden');
    viewer.style.display = '';

    const event = new KeyboardEvent('keydown', { key: 'VolumeUp', cancelable: true });
    document.dispatchEvent(event);

    expect(state.navigatePage).toHaveBeenCalledTimes(1);
    expect(state.navigatePage).toHaveBeenCalledWith(-1);
    expect(event.defaultPrevented).toBe(true);
  });

  test('AudioVolumeDown and AudioVolumeUp also navigate pages in fullscreen mode', () => {
    const viewer = document.getElementById('fullscreen-viewer');
    viewer.classList.remove('hidden');
    viewer.style.display = '';

    const downEvent = new KeyboardEvent('keydown', { key: 'AudioVolumeDown', cancelable: true });
    document.dispatchEvent(downEvent);
    expect(state.navigatePage).toHaveBeenNthCalledWith(1, 1);
    expect(downEvent.defaultPrevented).toBe(true);

    const upEvent = new KeyboardEvent('keydown', { key: 'AudioVolumeUp', cancelable: true });
    document.dispatchEvent(upEvent);
    expect(state.navigatePage).toHaveBeenNthCalledWith(2, -1);
    expect(upEvent.defaultPrevented).toBe(true);
  });

  test('does not navigate or preventDefault when not in fullscreen mode', () => {
    const viewer = document.getElementById('fullscreen-viewer');
    expect(viewer.classList.contains('hidden')).toBe(true);

    const downEvent = new KeyboardEvent('keydown', { key: 'VolumeDown', cancelable: true });
    const upEvent = new KeyboardEvent('keydown', { key: 'VolumeUp', cancelable: true });
    document.dispatchEvent(downEvent);
    document.dispatchEvent(upEvent);

    expect(state.navigatePage).not.toHaveBeenCalled();
    expect(downEvent.defaultPrevented).toBe(false);
    expect(upEvent.defaultPrevented).toBe(false);
  });

  test('does not navigate when fullscreen viewer is hidden via inline display:none', () => {
    const viewer = document.getElementById('fullscreen-viewer');
    viewer.classList.remove('hidden');
    viewer.style.display = 'none';

    const event = new KeyboardEvent('keydown', { key: 'VolumeDown', cancelable: true });
    document.dispatchEvent(event);

    expect(state.navigatePage).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  test('does not interfere when focus is inside an input element', () => {
    const viewer = document.getElementById('fullscreen-viewer');
    viewer.classList.remove('hidden');
    viewer.style.display = '';

    const input = document.getElementById('fullscreen-page-jump-input');
    const event = new KeyboardEvent('keydown', { key: 'VolumeDown', cancelable: true, bubbles: true });
    input.dispatchEvent(event);

    expect(state.navigatePage).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  test('ignores unrelated keys in fullscreen mode', () => {
    const viewer = document.getElementById('fullscreen-viewer');
    viewer.classList.remove('hidden');
    viewer.style.display = '';

    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
    document.dispatchEvent(event);

    expect(state.navigatePage).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});
