import { state } from '../../globals.js';
import { triggerEinkFlash } from '../../core/dom-utils.js';

const EINK_ZOOM_REFRESH_INTERVAL = 5;
let zoomCount = 0;

/**
 * Returns true when an e-ink display mode is active.
 */
export function isEinkMode() {
  const einkMode = state.einkMode || (typeof window !== 'undefined' ? window.einkMode : 'none');
  const bodyHasEink = typeof document !== 'undefined' && document.body && (
    document.body.classList.contains('eink-mode') || document.body.classList.contains('eink-color-mode')
  );
  return !!(bodyHasEink || (einkMode && einkMode !== 'none'));
}

/**
 * Tracks a speech bubble or panel zoom in e-ink mode and triggers
 * an anti-ghosting flash every 5th zoom.
 */
export function recordEinkZoom() {
  if (!isEinkMode()) return false;
  zoomCount += 1;
  if (zoomCount % EINK_ZOOM_REFRESH_INTERVAL === 0) {
    const mode = (state.einkMode && state.einkMode !== 'none') ? state.einkMode : 'monochrome';
    const flash = typeof state.triggerEinkFlash === 'function' ? state.triggerEinkFlash : triggerEinkFlash;
    flash(mode);
    return true;
  }
  return false;
}

/**
 * Resets the e-ink zoom counter.
 */
export function resetEinkZoomCount() {
  zoomCount = 0;
}

/**
 * Returns the current e-ink zoom counter value.
 */
export function getEinkZoomCount() {
  return zoomCount;
}

state.GuidedView = state.GuidedView || {};
state.GuidedView.isEinkMode = isEinkMode;
state.GuidedView.recordEinkZoom = recordEinkZoom;
state.GuidedView.resetEinkZoomCount = resetEinkZoomCount;
state.GuidedView.getEinkZoomCount = getEinkZoomCount;
