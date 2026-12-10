/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('True Fullscreen, Non-Overlapping Top Bar & Top-Left Clock', () => {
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

  function setupSandbox(html) {
    document.body.innerHTML = html;
    state = {
      fullscreenViewer: document.getElementById('fullscreen-viewer'),
      fullscreenTitle: document.getElementById('fullscreen-title'),
      fullscreenCloseBtn: document.getElementById('fullscreen-close-btn'),
      fullscreenImage: document.getElementById('fullscreen-image'),
      currentPageIndex: 0,
      getPageCounterTotal: jest.fn(() => 10),
      resetFullscreenZoom: jest.fn(),
      renderPage: jest.fn().mockResolvedValue(undefined)
    };

    sandbox = {
      window,
      document,
      state,
      Date,
      console: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
      setTimeout: (...args) => setTimeout(...args),
      clearTimeout: (...args) => clearTimeout(...args),
      setInterval: (...args) => setInterval(...args),
      clearInterval: (...args) => clearInterval(...args),
      syncFullscreenTitle: jest.fn(),
      hideFullscreenControls: jest.fn(),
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
  }

  afterEach(() => {
    jest.useRealTimers();
    delete document.documentElement.requestFullscreen;
    delete document.exitFullscreen;
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: null
    });
  });

  test('manifest.json configures display as fullscreen for PWA', () => {
    const manifestPath = path.resolve(__dirname, '../public/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    expect(manifest.display).toBe('fullscreen');
  });

  test('openFullscreen calls document.documentElement.requestFullscreen and tolerates rejections', async () => {
    setupSandbox(`
      <div id="fullscreen-viewer" class="fullscreen-viewer hidden">
        <div id="fullscreen-header" class="fullscreen-header">
          <span id="fullscreen-clock" class="fullscreen-clock"></span>
          <div id="fullscreen-title" class="fullscreen-title hidden"></div>
          <button id="fullscreen-close-btn" class="fullscreen-close-button"></button>
        </div>
        <div id="fullscreen-image-container" class="fullscreen-image-container">
          <img id="fullscreen-image" src="page1.jpg" />
        </div>
      </div>
    `);

    const requestFullscreen = jest.fn().mockRejectedValue(new Error('Gesture required'));
    document.documentElement.requestFullscreen = requestFullscreen;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });

    expect(() => sandbox.openFullscreen()).not.toThrow();
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    await sandbox.closeFullscreen();
  });

  test('closeFullscreen calls document.exitFullscreen when document.fullscreenElement is active', async () => {
    setupSandbox(`
      <div id="fullscreen-viewer" class="fullscreen-viewer">
        <div id="fullscreen-header" class="fullscreen-header">
          <span id="fullscreen-clock" class="fullscreen-clock"></span>
          <div id="fullscreen-title" class="fullscreen-title hidden"></div>
          <button id="fullscreen-close-btn" class="fullscreen-close-button"></button>
        </div>
        <div id="fullscreen-image-container" class="fullscreen-image-container">
          <img id="fullscreen-image" src="page1.jpg" />
        </div>
      </div>
    `);

    const exitFullscreen = jest.fn().mockResolvedValue(undefined);
    document.exitFullscreen = exitFullscreen;
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: document.documentElement
    });

    await sandbox.closeFullscreen();
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  test('closeFullscreen does not call exitFullscreen when document.fullscreenElement is null', async () => {
    setupSandbox(`
      <div id="fullscreen-viewer" class="fullscreen-viewer">
        <img id="fullscreen-image" src="page1.jpg" />
      </div>
    `);

    const exitFullscreen = jest.fn().mockResolvedValue(undefined);
    document.exitFullscreen = exitFullscreen;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });

    await sandbox.closeFullscreen();
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  test('openFullscreen creates clock element if missing, formats HH:MM, updates periodically, and cleans up on close', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 5, 15, 9, 5, 0));

    setupSandbox(`
      <div id="fullscreen-viewer" class="fullscreen-viewer hidden">
        <div id="fullscreen-title" class="fullscreen-title hidden"></div>
        <button id="fullscreen-close-btn" class="fullscreen-close-button"></button>
        <div id="fullscreen-image-container" class="fullscreen-image-container">
          <img id="fullscreen-image" src="page1.jpg" />
        </div>
        <div id="fullscreen-bottom-bar" class="fullscreen-bottom-bar">
          <div id="fullscreen-info-bar" class="fullscreen-info-bar"></div>
        </div>
      </div>
    `);

    sandbox.openFullscreen();

    const clockEl = document.getElementById('fullscreen-clock');
    expect(clockEl).not.toBeNull();
    expect(clockEl.parentElement.id).toBe('fullscreen-viewer');
    expect(clockEl.textContent).toBe('09:05');

    // Calling openFullscreen again should not duplicate the clock element
    sandbox.openFullscreen();
    expect(document.querySelectorAll('#fullscreen-clock').length).toBe(1);

    // Advance time by 60 seconds -> interval should update clock to 09:06
    jest.advanceTimersByTime(60000);
    expect(clockEl.textContent).toBe('09:06');

    // Close fullscreen -> interval must be cleaned up
    await sandbox.closeFullscreen();
    jest.advanceTimersByTime(120000);
    expect(clockEl.textContent).toBe('09:06');
  });

  test('index.html and style.css define non-overlapping flex-column persistent bottom bar and top-left clock', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../public/index.html'), 'utf-8');
    const css = fs.readFileSync(path.resolve(__dirname, '../public/style.css'), 'utf-8');

    expect(html).toContain('id="fullscreen-bottom-bar"');
    expect(html).toContain('id="fullscreen-clock"');
    expect(html).toContain('id="fullscreen-image-container"');

    expect(css).toMatch(/\.fullscreen-viewer\s*\{[^}]*flex-direction:\s*column/s);
    expect(css).toMatch(/\.fullscreen-image-container\s*\{[^}]*flex:\s*1[^;]*;[^}]*min-height:\s*0/s);
    expect(css).toMatch(/\.fullscreen-bottom-bar\s*\{[^}]*flex:\s*0\s+0\s+auto/s);
    expect(css).toMatch(/\.fullscreen-clock\s*\{[^}]*position:\s*fixed/s);
    expect(css).toMatch(/\.fullscreen-clock\s*\{[^}]*top:\s*env\(safe-area-inset-top/s);
    expect(css).toMatch(/\.fullscreen-clock\s*\{[^}]*left:\s*env\(safe-area-inset-left/s);
    expect(css).not.toMatch(/\.fullscreen-info-bar\s*\{[^}]*position:\s*fixed/s);
  });
});
