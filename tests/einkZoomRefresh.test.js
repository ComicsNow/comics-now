/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadIntoSandbox(relPath, sandbox) {
  const fullPath = path.resolve(__dirname, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing module: ${relPath}`);
  }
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

function createGuidedModesSandbox({ einkMode = 'none', mangaMode = false } = {}) {
  document.body.className = '';
  document.body.innerHTML = `
    <div id="fullscreen-viewer">
      <img id="fullscreen-image" src="page.jpg" />
    </div>
  `;

  const bubbles = [
    [10, 10, 50, 50],
    [100, 10, 50, 50],
    [200, 10, 50, 50],
    [300, 10, 50, 50],
    [400, 10, 50, 50],
    [500, 10, 50, 50]
  ];
  const panels = [
    [0, 0, 200, 200],
    [200, 0, 200, 200],
    [400, 0, 200, 200],
    [0, 200, 200, 200],
    [200, 200, 200, 200],
    [400, 200, 200, 200]
  ];

  const triggerEinkFlash = jest.fn();
  const state = {
    einkMode,
    fullscreenPage: 0,
    currentComic: { id: 'comic-1', guidedViewStatus: 'completed', mangaMode },
    triggerEinkFlash,
    showFullscreenControls: jest.fn(),
    GuidedView: {
      isFullscreenOpen: () => true,
      isMangaComic: () => mangaMode,
      loadGuidedView: jest.fn(async () => ({ pages: {} })),
      refreshRender: jest.fn(),
      updateToggleUI: jest.fn(),
      updateBubbleToggleUI: jest.fn(),
      updateWesternSpeechZoomUI: jest.fn(),
      updateMangaPanelZoomUI: jest.fn(),
      updateMangaSpeechZoomUI: jest.fn(),
      applyClasses: jest.fn(),
      applyZoomCss: jest.fn(),
      applyTransform: jest.fn(),
      applyBubbleOverlay: jest.fn(),
      currentPageBubbles: () => bubbles,
      currentPagePanels: () => panels,
      mangaPageBubbles: () => bubbles,
      classifyMangaPage: () => panels
    }
  };

  const sandbox = {
    window,
    document,
    console,
    state,
    triggerEinkFlash,
    performance: { now: () => 1000 },
    Date,
    setTimeout,
    clearTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  loadIntoSandbox('../public/js/viewer/guided/mode-registry.js', sandbox);
  loadIntoSandbox('../public/js/viewer/guided/eink-zoom.js', sandbox);
  loadIntoSandbox('../public/js/viewer/guided/modes/guided.js', sandbox);
  loadIntoSandbox('../public/js/viewer/guided/modes/bubble.js', sandbox);
  loadIntoSandbox('../public/js/viewer/guided/modes/western-speech-zoom.js', sandbox);
  loadIntoSandbox('../public/js/viewer/guided/modes/manga-panel-zoom.js', sandbox);
  loadIntoSandbox('../public/js/viewer/guided/modes/manga-speech-zoom.js', sandbox);
  loadIntoSandbox('../public/js/viewer/guided/index.js', sandbox);

  return { sandbox, state, triggerEinkFlash, bubbles, panels };
}

describe('E-ink anti-ghosting refresh every 5th speech bubble or panel zoom', () => {
  test('does NOT trigger triggerEinkFlash when einkMode is "none"', async () => {
    const { sandbox, triggerEinkFlash, bubbles } = createGuidedModesSandbox({ einkMode: 'none' });
    await sandbox.WesternSpeechZoomMode.enable();

    for (let i = 0; i < 6; i++) {
      const [bx, by] = bubbles[i];
      expect(sandbox.WesternSpeechZoomMode.handleImageClick(bx + 10, by + 10)).toBe(true);
    }

    expect(triggerEinkFlash).not.toHaveBeenCalled();
  });

  test('BubbleMode triggers triggerEinkFlash on every 5th zoom (tryAdvance and handleImageClick)', async () => {
    const { sandbox, triggerEinkFlash, bubbles } = createGuidedModesSandbox({ einkMode: 'monochrome' });
    await sandbox.BubbleMode.enable();

    // Zooms 1-4 via tryAdvance
    for (let i = 0; i < 4; i++) {
      expect(sandbox.BubbleMode.tryAdvance(1)).toBe(true);
    }
    expect(triggerEinkFlash).not.toHaveBeenCalled();

    // 5th zoom via tryAdvance -> flash!
    expect(sandbox.BubbleMode.tryAdvance(1)).toBe(true);
    expect(triggerEinkFlash).toHaveBeenCalledTimes(1);

    // Zooms 6-9 via handleImageClick -> no flash
    for (let i = 0; i < 4; i++) {
      const [bx, by] = bubbles[i];
      expect(sandbox.BubbleMode.handleImageClick(bx + 10, by + 10)).toBe(true);
    }
    expect(triggerEinkFlash).toHaveBeenCalledTimes(1);

    // 10th zoom via handleImageClick -> flash!
    expect(sandbox.BubbleMode.handleImageClick(bubbles[4][0] + 10, bubbles[4][1] + 10)).toBe(true);
    expect(triggerEinkFlash).toHaveBeenCalledTimes(2);
  });

  test('GuidedMode triggers triggerEinkFlash on every 5th panel zoom', async () => {
    const { sandbox, triggerEinkFlash } = createGuidedModesSandbox({ einkMode: 'color' });
    await sandbox.GuidedMode.enable();

    for (let i = 0; i < 4; i++) {
      expect(sandbox.GuidedMode.tryAdvance(1)).toBe(true);
    }
    expect(triggerEinkFlash).not.toHaveBeenCalled();

    expect(sandbox.GuidedMode.tryAdvance(1)).toBe(true);
    expect(triggerEinkFlash).toHaveBeenCalledTimes(1);
  });

  test('WesternSpeechZoomMode triggers triggerEinkFlash on every 5th speech bubble zoom', async () => {
    const { sandbox, triggerEinkFlash, bubbles } = createGuidedModesSandbox({ einkMode: 'monochrome' });
    await sandbox.WesternSpeechZoomMode.enable();

    for (let i = 0; i < 4; i++) {
      expect(sandbox.WesternSpeechZoomMode.handleImageClick(bubbles[i][0] + 10, bubbles[i][1] + 10)).toBe(true);
    }
    expect(triggerEinkFlash).not.toHaveBeenCalled();

    expect(sandbox.WesternSpeechZoomMode.handleImageClick(bubbles[4][0] + 10, bubbles[4][1] + 10)).toBe(true);
    expect(triggerEinkFlash).toHaveBeenCalledTimes(1);
  });

  test('MangaPanelZoomMode triggers triggerEinkFlash on every 5th panel or bubble zoom', async () => {
    const { sandbox, triggerEinkFlash, bubbles, panels } = createGuidedModesSandbox({ einkMode: 'monochrome', mangaMode: true });
    await sandbox.MangaPanelZoomMode.enable();

    // 2 bubble zooms + 2 panel zooms = 4 zooms -> no flash
    expect(sandbox.MangaPanelZoomMode.handleImageClick(bubbles[0][0] + 10, bubbles[0][1] + 10)).toBe(true);
    expect(sandbox.MangaPanelZoomMode.handleImageClick(bubbles[1][0] + 10, bubbles[1][1] + 10)).toBe(true);
    expect(sandbox.MangaPanelZoomMode.handleImageClick(panels[2][0] + 100, panels[2][1] + 100)).toBe(true);
    expect(sandbox.MangaPanelZoomMode.handleImageClick(panels[3][0] + 100, panels[3][1] + 100)).toBe(true);
    expect(triggerEinkFlash).not.toHaveBeenCalled();

    // 5th zoom (panel) -> flash!
    expect(sandbox.MangaPanelZoomMode.handleImageClick(panels[4][0] + 100, panels[4][1] + 100)).toBe(true);
    expect(triggerEinkFlash).toHaveBeenCalledTimes(1);
  });

  test('MangaSpeechZoomMode triggers triggerEinkFlash on every 5th speech bubble zoom', async () => {
    const { sandbox, triggerEinkFlash, bubbles } = createGuidedModesSandbox({ einkMode: 'monochrome', mangaMode: true });
    await sandbox.MangaSpeechZoomMode.enable();

    for (let i = 0; i < 4; i++) {
      expect(sandbox.MangaSpeechZoomMode.handleImageClick(bubbles[i][0] + 10, bubbles[i][1] + 10)).toBe(true);
    }
    expect(triggerEinkFlash).not.toHaveBeenCalled();

    expect(sandbox.MangaSpeechZoomMode.handleImageClick(bubbles[4][0] + 10, bubbles[4][1] + 10)).toBe(true);
    expect(triggerEinkFlash).toHaveBeenCalledTimes(1);
  });
});
