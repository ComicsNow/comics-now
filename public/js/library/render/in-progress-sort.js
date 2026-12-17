import { state, actions } from '../../globals.js';

const IN_PROGRESS_SORT_STORAGE_KEY = 'in_progress_sort_order';

const getActions = () =>
  (typeof actions !== 'undefined' && actions?.navigation)
    ? actions
    : (typeof globalThis !== 'undefined' ? globalThis.__COMICS_STORE__?.actions : null);

/**
 * Normalize an in-progress sort order value to 'last-read' or 'alphabetical'.
 * @param {string} order
 * @returns {'last-read'|'alphabetical'}
 */
export function normalizeInProgressSortOrder(order) {
  return order === 'alphabetical' ? 'alphabetical' : 'last-read';
}

/**
 * Extract numeric last-read timestamp (epoch ms) from a comic object.
 * @param {Object} comic
 * @returns {number}
 */
export function getComicLastReadTimestamp(comic) {
  if (!comic || typeof comic !== 'object') return 0;
  const raw =
    comic.lastReadAt ??
    comic.progress?.lastReadAt ??
    comic.lastReadTimestamp ??
    comic.progressUpdatedAt ??
    0;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) return num;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  const ts = Number(raw);
  return Number.isFinite(ts) && ts > 0 ? ts : 0;
}

/**
 * Resolve display title for alphabetical sorting of comics.
 * @param {Object} comic
 * @returns {string}
 */
export function getComicSortTitle(comic) {
  if (!comic || typeof comic !== 'object') return '';
  const applyDisplay = state.applyDisplayInfoToComic || (typeof window !== 'undefined' ? window.applyDisplayInfoToComic : null);
  if (typeof applyDisplay === 'function') {
    const info = applyDisplay(comic);
    if (info?.displayTitle) return String(info.displayTitle);
  }
  return String(comic.displayTitle || comic.metadata?.Title || comic.name || '');
}

/**
 * Sort In Progress comics by last read (newest first) or alphabetically.
 * Returns a new array without mutating the input.
 * @param {Array<Object>} comics
 * @param {string} [order]
 * @returns {Array<Object>}
 */
export function sortInProgressComics(comics, order = state.inProgressSortOrder) {
  if (!Array.isArray(comics) || comics.length <= 1) {
    return Array.isArray(comics) ? [...comics] : [];
  }

  const normalized = normalizeInProgressSortOrder(order);
  return [...comics].sort((a, b) => {
    if (normalized === 'last-read') {
      const tsA = getComicLastReadTimestamp(a);
      const tsB = getComicLastReadTimestamp(b);
      if (tsA !== tsB) {
        return tsB - tsA;
      }
    }
    const titleA = getComicSortTitle(a);
    const titleB = getComicSortTitle(b);
    return titleA.localeCompare(titleB, undefined, { numeric: true, sensitivity: 'base' });
  });
}

/**
 * Sync visibility and selected value of the In Progress sort dropdown.
 * @param {string} [filter]
 * @param {string} [order]
 */
export function syncInProgressSortControls(filter = state.activeFilter, order = state.inProgressSortOrder) {
  if (typeof document === 'undefined') return;
  const container = document.getElementById('in-progress-sort-container');
  const select = document.getElementById('in-progress-sort-select');
  if (container) {
    if (filter === 'in-progress') {
      container.classList.remove('hidden');
    } else {
      container.classList.add('hidden');
    }
  }
  if (select) {
    select.value = normalizeInProgressSortOrder(order);
  }
}

/**
 * Persist and apply the In Progress sort order preference.
 * @param {string} order
 */
export function setInProgressSortOrder(order) {
  const normalized = normalizeInProgressSortOrder(order);
  const actionsRef = getActions();
  if (actionsRef?.navigation?.setInProgressSortOrder) {
    actionsRef.navigation.setInProgressSortOrder(normalized);
  } else {
    state.inProgressSortOrder = normalized;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(IN_PROGRESS_SORT_STORAGE_KEY, normalized);
      } catch {}
    }
  }

  syncInProgressSortControls(state.activeFilter, normalized);

  if (state.activeFilter === 'in-progress') {
    const currentSmartFilter = state.activeSmartFilter || null;
    const renderScope = state._renderForActiveScope || (typeof window !== 'undefined' ? window._renderForActiveScope : null);
    const applyFilter = state.applyFilterAndRender || (typeof window !== 'undefined' ? window.applyFilterAndRender : null);
    if (currentSmartFilter && typeof renderScope === 'function') {
      renderScope(currentSmartFilter);
    } else if (typeof applyFilter === 'function') {
      applyFilter({ skipCountUpdate: true });
    }
  }
}

/**
 * Initialize In Progress sort controls from persisted preference and wire change listener.
 */
export function initInProgressSortControls() {
  if (typeof document === 'undefined') return;
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(IN_PROGRESS_SORT_STORAGE_KEY) : null;
  const currentOrder = normalizeInProgressSortOrder(saved || state.inProgressSortOrder);

  const actionsRef = getActions();
  if (actionsRef?.navigation?.setInProgressSortOrder) {
    actionsRef.navigation.setInProgressSortOrder(currentOrder);
  } else {
    state.inProgressSortOrder = currentOrder;
  }

  const select = document.getElementById('in-progress-sort-select');
  if (select && !select._inProgressSortWired) {
    select._inProgressSortWired = true;
    select.addEventListener('change', (e) => {
      setInProgressSortOrder(e.target.value);
    });
  }

  syncInProgressSortControls(state.activeFilter, currentOrder);
}
