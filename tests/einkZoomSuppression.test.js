/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadIntoSandbox(relPath, sandbox) {
  const fullPath = path.resolve(__dirname, relPath);
  const content = fs.readFileSync(fullPath, 'utf8');
  const cleanContent = content
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+const\s+/g, 'var ')
    .replace(/export\s+let\s+/g, 'var ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/export\s+async\s+function\s+/g, 'async function ')
    .replace(/\bconst\s+/g, 'var ')
    .replace(/\blet\s+/g, 'var ')
    .replace(/export\s+\{[\s\S]*?\};?/g, '')
    .replace(/export\s+default\s+[\s\S]*?;?/g, '');
  vm.runInContext(cleanContent, sandbox);
}

describe('E-Ink auto-refresh suppression during panel press, speech bubble zoom, and double-tap zoom', () => {
  describe('guided/input.js', () => {
    function setupGuidedInputSandbox({ manualOverrideBox = null, edgeHit = null, handleImageClickResult = true } = {}) {
      document.body.innerHTML = `
        <div id="fullscreen-viewer">
          <div id="fullscreen-nav-left"></div>
          <img id="fullscreen-image" src="page.jpg" />
        </div>
      `;
      const img = document.getElementById('fullscreen-image');
      Object.defineProperty(img, 'naturalWidth', { value: 1000, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: 1500, configurable: true });
      img.getBoundingClientRect = () => ({ left: 0, top: 0, right: 500, bottom: 750, width: 500, height: 750 });

      let currentOverride = manualOverrideBox;
      const activeMode = {
        handleImageClick: jest.fn(() => handleImageClickResult)
      };

      const state = {
        fullscreenImage: img,
        triggerEinkFlash: jest.fn(),
        cancelPendingSideNav: jest.fn(),
        hideFullscreenControls: jest.fn(),
        showFullscreenControls: jest.fn(),
        GuidedView: {
          refreshRender: jest.fn(),
          findEdgeBubbleAtClient: jest.fn(() => edgeHit),
          ModeRegistry: {
            getActiveMode: () => activeMode,
            getActiveModeName: () => 'western-speech-zoom',
            getManualOverrideBox: () => currentOverride,
            setManualOverrideBox: jest.fn((box) => { currentOverride = box; })
          }
        }
      };

      const sandbox = {
        window,
        document,
        console,
        state,
        performance: { now: () => 1000 },
        Date,
        setTimeout,
        clearTimeout
      };
      sandbox.globalThis = sandbox;
      vm.createContext(sandbox);
      loadIntoSandbox('../public/js/viewer/guided/input.js', sandbox);
      return { sandbox, state, img, activeMode };
    }

    test('does not trigger e-ink flash when pressing a panel or speech bubble', () => {
      const { sandbox, state, activeMode } = setupGuidedInputSandbox({ handleImageClickResult: true });
      const event = {
        clientX: 250,
        clientY: 375,
        target: document.getElementById('fullscreen-image'),
        preventDefault: jest.fn(),
        stopPropagation: jest.fn()
      };
      sandbox.handleImageClick(event);
      expect(activeMode.handleImageClick).toHaveBeenCalled();
      expect(state.triggerEinkFlash).not.toHaveBeenCalled();
    });

    test('does not trigger e-ink flash when pressing an edge speech bubble', () => {
      const { sandbox, state, activeMode } = setupGuidedInputSandbox({
        edgeHit: { nx: 50, ny: 100, hitOptions: {} },
        handleImageClickResult: true
      });
      const event = {
        clientX: 20,
        clientY: 300,
        target: document.getElementById('fullscreen-nav-left'),
        preventDefault: jest.fn(),
        stopPropagation: jest.fn()
      };
      sandbox.handleImageClick(event);
      expect(activeMode.handleImageClick).toHaveBeenCalled();
      expect(state.triggerEinkFlash).not.toHaveBeenCalled();
    });

    test('does not trigger e-ink flash when dismissing manual override zoom on click', () => {
      const { sandbox, state } = setupGuidedInputSandbox({ manualOverrideBox: [10, 10, 100, 100] });
      const event = {
        clientX: 250,
        clientY: 375,
        target: document.getElementById('fullscreen-image'),
        preventDefault: jest.fn(),
        stopPropagation: jest.fn()
      };
      sandbox.handleImageClick(event);
      expect(state.GuidedView.ModeRegistry.setManualOverrideBox).toHaveBeenCalledWith(null);
      expect(state.triggerEinkFlash).not.toHaveBeenCalled();
    });

    test('does not trigger e-ink flash on double-tap zoom in or out', () => {
      const { sandbox, state } = setupGuidedInputSandbox({ manualOverrideBox: null });
      const event = {
        type: 'pointerup',
        clientX: 250,
        clientY: 375,
        target: document.getElementById('fullscreen-image'),
        preventDefault: jest.fn(),
        stopPropagation: jest.fn()
      };
      // Zoom in
      sandbox.handleDoubleClickZoom(event);
      expect(state.GuidedView.ModeRegistry.setManualOverrideBox).toHaveBeenCalled();
      expect(state.triggerEinkFlash).not.toHaveBeenCalled();

      // Advance time past 250ms debounce and zoom out
      sandbox.performance.now = () => 2000;
      sandbox.handleDoubleClickZoom(event);
      expect(state.GuidedView.ModeRegistry.setManualOverrideBox).toHaveBeenCalledWith(null);
      expect(state.triggerEinkFlash).not.toHaveBeenCalled();
    });
  });

  describe('fullscreen/gestures.js', () => {
    test('does not trigger e-ink flash on double-tap zoom in guided mode', () => {
      document.body.innerHTML = `<img id="fullscreen-image" src="page.jpg" />`;
      const img = document.getElementById('fullscreen-image');
      Object.defineProperty(img, 'naturalWidth', { value: 1000, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: 1500, configurable: true });
      img.getBoundingClientRect = () => ({ left: 0, top: 0, right: 500, bottom: 750, width: 500, height: 750 });

      const activeMode = { onPageRendered: jest.fn() };
      const state = {
        fullscreenImage: img,
        isFullImageMode: false,
        isContinuousMode: false,
        triggerEinkFlash: jest.fn(),
        GuidedView: {
          isAnyActive: () => true,
          refreshRender: jest.fn(),
          ModeRegistry: {
            getActiveModeName: () => 'western-speech-zoom',
            getActiveMode: () => activeMode,
            getManualOverrideBox: () => null,
            setManualOverrideBox: jest.fn()
          }
        }
      };

      const sandbox = {
        window,
        document,
        console,
        state,
        global: state,
        canonicalGlobal: state,
        performance: { now: () => 1000 },
        Date,
        setTimeout,
        clearTimeout
      };
      sandbox.globalThis = sandbox;
      vm.createContext(sandbox);
      loadIntoSandbox('../public/js/viewer/fullscreen/gestures.js', sandbox);

      sandbox.triggerZoomAtClient(250, 375);
      expect(state.GuidedView.ModeRegistry.setManualOverrideBox).toHaveBeenCalled();
      expect(state.triggerEinkFlash).not.toHaveBeenCalled();
    });
  });
});
