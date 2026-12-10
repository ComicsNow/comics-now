import { state } from '../../../globals.js';
import { recordEinkZoom } from '../eink-zoom.js';

const trackEinkZoom = () => (typeof recordEinkZoom === 'function' ? recordEinkZoom : state.GuidedView?.recordEinkZoom)?.();

let active = false;
let hotZoomIndex = -1;

export const WesternSpeechZoomMode = {
  async enable() {
    if (!state.GuidedView.isFullscreenOpen()) return false;
    const comic = state.currentComic || window.currentComic;
    if (!comic || comic.guidedViewStatus !== 'completed' || comic.mangaMode) return false;
    const data = await state.GuidedView.loadGuidedView(comic.id);
    if (!data) return false;

    active = true;
    hotZoomIndex = -1;
    state.GuidedView.refreshRender();
    this.updateUI();
    const showControls = state.showFullscreenControls || window.showFullscreenControls;
    if (typeof showControls === 'function') {
      showControls(false); // force show, no autohide
    }
    return true;
  },

  disable() {
    active = false;
    hotZoomIndex = -1;
    state.GuidedView.refreshRender();
    this.updateUI();
    const showControls = state.showFullscreenControls || window.showFullscreenControls;
    if (typeof showControls === 'function') {
      showControls(true); // restart autohide timer
    }
  },

  toggle() {
    return state.GuidedView.ModeRegistry.toggle('western-speech-zoom');
  },

  updateUI() {
    state.GuidedView.updateWesternSpeechZoomUI(active);
  },

  isActive() {
    return active;
  },

  getRenderState() {
    if (!active) return { targetBox: null, isPanelZoom: false };

    const bubbles = (typeof state.GuidedView.currentPageBubbles === 'function')
      ? state.GuidedView.currentPageBubbles()
      : [];
    let targetBox = null;
    if (hotZoomIndex >= 0 && hotZoomIndex < bubbles.length) {
      targetBox = bubbles[hotZoomIndex];
    }

    return { targetBox, isPanelZoom: false };
  },

  tryAdvance(direction) {
    return false;
  },

  onPageRendered() {
    if (active) {
      hotZoomIndex = -1;
    }
  },

  handleImageClick(nx, ny, options = {}) {
    if (!active) return false;

    // Western speech zoom only zooms speech bubbles (with expanded hit area)
    const bubbles = (typeof state.GuidedView.currentPageBubbles === 'function')
      ? state.GuidedView.currentPageBubbles()
      : [];
    const findBubble = state.GuidedView.findBubbleAtPoint || (typeof window !== 'undefined' && window.GuidedView?.findBubbleAtPoint);
    let bestIndex = (typeof findBubble === 'function') ? findBubble(bubbles, nx, ny, options) : -1;
    if (bestIndex === -1 && typeof findBubble !== 'function') {
      let minArea = Infinity;
      for (let i = 0; i < bubbles.length; i++) {
        const [bx, by, bw, bh] = bubbles[i];
        if (nx >= bx && nx <= bx + bw && ny >= by && ny <= by + bh) {
          const area = bw * bh;
          if (area < minArea) { minArea = area; bestIndex = i; }
        }
      }
    }

    if (bestIndex !== -1) {
      hotZoomIndex = (hotZoomIndex === bestIndex) ? -1 : bestIndex;
      state.GuidedView.refreshRender();
      trackEinkZoom();
      return true;
    } else if (hotZoomIndex !== -1) {
      hotZoomIndex = -1;
      state.GuidedView.refreshRender();
      trackEinkZoom();
      return true;
    }

    return false;
  }
};

state.GuidedView.ModeRegistry.register('western-speech-zoom', WesternSpeechZoomMode);
