import { state, global as canonicalGlobal, actions, getRelativePath } from '../globals.js';
import { getLibraryStatusCounts } from './status.js';
import { syncSeriesSortControls } from './render/series-sort.js';

const global = typeof canonicalGlobal !== 'undefined' ? canonicalGlobal : new Proxy(typeof window !== 'undefined' ? window : globalThis, {
  get: (t, p) => (typeof state !== 'undefined' && p in state) ? state[p] : t[p],
  set: (t, p, v) => { if (typeof state !== 'undefined') state[p] = v; try { t[p] = v; } catch {} return true; }
});
const actionsRef = (typeof actions !== 'undefined' && actions?.navigation) ? actions : global?.actions;

export function filterLibrary(originalLibrary, filter) {
  return originalLibrary;
}

export function goToInitialView() {
  if (typeof window.closeFullscreen === 'function') {
    try {
      window.closeFullscreen();
    } catch (e) {
      console.error('Failed to close fullscreen viewer:', e);
    }
  }

  if (typeof window.closeSettingsModal === 'function') {
    try {
      window.closeSettingsModal();
    } catch (e) {}
  }
  if (typeof window.closeCTModal === 'function') {
    try {
      window.closeCTModal();
    } catch (e) {}
  }
  if (typeof window.closeReadingListModal === 'function') {
    try {
      window.closeReadingListModal();
    } catch (e) {}
  }
  if (window.ReadingLists && typeof window.ReadingLists.closeAddToListModal === 'function') {
    try {
      window.ReadingLists.closeAddToListModal();
    } catch (e) {}
  }

  ['directory-selection-modal', 'settings-modal', 'ct-modal', 'reading-list-modal', 'add-to-list-modal'].forEach(id => {
    document.getElementById(id)?.classList.add('hidden');
  });

  if (actionsRef?.navigation?.setFilter) {
    actionsRef.navigation.setFilter('smart', null);
    actionsRef.navigation.setFilter('status', 'all');
  } else {
    global.activeSmartFilter = null;
    global.activeFilter = 'all';
  }
  global._userSelectedFilter = true;
  if (typeof window !== 'undefined') {
    window.activeSmartFilter = null;
    window.activeFilter = 'all';
  }

  syncStatusFilterButtons('all');

  if (typeof window !== 'undefined') {
    window.currentRootFolder = null;
    window.currentPublisher = null;
    window.currentSeries = null;
    window.currentFolderPath = null;
  }
  global.currentRootFolder = null;
  global.currentPublisher = null;
  global.currentSeries = null;
  global.currentFolderPath = null;

  if (typeof global.showRootFolderList === 'function') {
    global.showRootFolderList({ force: true });
  } else if (typeof global.updateFilterButtonCounts === 'function') {
    global.updateFilterButtonCounts();
  }

  if (!global._isNavigatingFromRouter && global.router) {
    global.router.navigate('/', true);
  }
}

if (typeof window !== 'undefined') window.goToInitialView = goToInitialView;

export function syncStatusFilterButtons(filter = 'all') {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.filter-btn').forEach(btn => {
    const isTarget = (btn.dataset?.filter || 'all') === filter;
    if (isTarget) {
      btn.classList.add('active', 'bg-purple-600');
      btn.classList.remove('bg-gray-700', 'hover:bg-gray-600');
    } else {
      btn.classList.remove('active', 'bg-purple-600');
      btn.classList.add('bg-gray-700', 'hover:bg-gray-600');
    }
  });
  if (typeof syncSeriesSortControls === 'function') {
    syncSeriesSortControls();
  }
}

/**
 * Default to the "in-progress" filter on initial root startup when in-progress
 * comics exist, without overriding explicit user selections or deep-link URLs.
 */
export function applyDefaultStartupFilter() {
  if (state._userSelectedFilter) return false;
  if (state.activeSmartFilter) return false;

  const currentFilter = state.activeFilter || 'all';
  if (currentFilter !== 'all') return false;

  const relPath = typeof getRelativePath === 'function' ? getRelativePath() : '/';
  const search = (typeof window !== 'undefined' && window.location && window.location.search) || '';
  if ((relPath && relPath !== '/') || search) {
    return false;
  }

  const library = state.library;
  if (!library || typeof library !== 'object') return false;

  const counts = getLibraryStatusCounts(library);
  if (!counts || (counts.inProgress || 0) <= 0) return false;

  if (actionsRef?.navigation?.setFilter) {
    actionsRef.navigation.setFilter('status', 'in-progress');
  } else {
    global.activeFilter = 'in-progress';
  }
  if (typeof window !== 'undefined') {
    window.activeFilter = 'in-progress';
  }
  if (actionsRef?.navigation?.setSeriesSortOrder) {
    actionsRef.navigation.setSeriesSortOrder('last-read');
  } else {
    global.seriesSortOrder = 'last-read';
  }
  if (typeof window !== 'undefined') {
    window.seriesSortOrder = 'last-read';
  }
  if (typeof syncSeriesSortControls === 'function') {
    syncSeriesSortControls('last-read');
  }
  syncStatusFilterButtons('in-progress');
  return true;
}

export function handleFilterClick(event) {
  const button = event.target.closest('.filter-btn');
  if (!button) return;

  const filter = button.dataset.filter || 'all';

  global._userSelectedFilter = true;
  if (actionsRef?.navigation?.setFilter) {
    actionsRef.navigation.setFilter('status', filter);
  } else {
    global.activeFilter = filter;
  }
  if (typeof window !== 'undefined') window.activeFilter = filter;

  const defaultSortOrder = filter === 'in-progress'
    ? 'last-read'
    : (filter === 'unread' || filter === 'read' ? 'name' : null);
  if (defaultSortOrder) {
    if (actionsRef?.navigation?.setSeriesSortOrder) {
      actionsRef.navigation.setSeriesSortOrder(defaultSortOrder);
    } else {
      global.seriesSortOrder = defaultSortOrder;
    }
    if (typeof window !== 'undefined') window.seriesSortOrder = defaultSortOrder;
    if (typeof syncSeriesSortControls === 'function') {
      syncSeriesSortControls(defaultSortOrder);
    }
  }
  syncStatusFilterButtons(filter);

  if (filter === 'all') {
    if (typeof global.goToInitialView === 'function') {
      return global.goToInitialView();
    }
  }

  if (typeof global.updateFilterButtonCounts === 'function') {
    global.updateFilterButtonCounts();
  }
  
  const currentSmartFilter = global.activeSmartFilter || null;
  if (currentSmartFilter && typeof global._renderForActiveScope === 'function') {
    global._renderForActiveScope(currentSmartFilter);
  } else if (typeof global.applyFilterAndRender === 'function') {
    global.applyFilterAndRender({ skipCountUpdate: true });
  }
}
