/**
 * Unidirectional Action Dispatchers for Navigation and Filter states.
 * Coordinates mutations to currentView, breadcrumb context, filters, and series sorting.
 */
export function createNavigationActions(store) {
  return {
    /**
     * Change current application view with hierarchical context.
     * @param {string} view - 'root' | 'publisher' | 'series' | 'comic' | 'smartlist' | 'viewer' | 'search'
     * @param {Object} [context] - { publisher, series, folder, folderPath }
     */
    setView(view, context = {}) {
      store.set('currentView', view, 'navigation.setView');

      if (context.publisher !== undefined) {
        store.set('currentPublisher', context.publisher, 'navigation.setView');
      }
      if (context.series !== undefined) {
        store.set('currentSeries', context.series, 'navigation.setView');
      }
      if (context.folder !== undefined) {
        store.set('currentRootFolder', context.folder, 'navigation.setView');
      }
      if (context.folderPath !== undefined) {
        store.set('currentFolderPath', context.folderPath, 'navigation.setView');
      }

      store.bus.emit('navigation:viewChanged', { view, context });
    },

    /**
     * Set active filter by type.
     * @param {'status'|'alpha'|'smart'} filterType
     * @param {string|null} value
     */
    setFilter(filterType, value) {
      if (filterType === 'status') {
        store.set('activeFilter', value, 'filter.set');
      } else if (filterType === 'alpha') {
        store.set('activeAlphaFilter', value, 'filter.set');
      } else if (filterType === 'smart') {
        store.set('activeSmartFilter', value, 'filter.set');
      }

      store.bus.emit('filter:changed', { filterType, value });
    },

    /**
     * Update unified sort order ('last-read' | 'name' | 'date-asc' | 'date-desc').
     */
    setSeriesSortOrder(order) {
      const normalized = order === 'alphabetical' ? 'name' : (order || 'last-read');
      store.set('seriesSortOrder', normalized, 'navigation.setSortOrder');
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('publisher_series_sort', normalized);
          localStorage.setItem('seriesSortOrder', normalized);
        } catch {}
      }
      store.bus.emit('navigation:sortChanged', { order: normalized });
    },

    /**
     * Legacy bridge: forward In Progress sort order to unified seriesSortOrder.
     */
    setInProgressSortOrder(order) {
      const mapped = order === 'alphabetical' ? 'name' : 'last-read';
      store.set('inProgressSortOrder', order === 'alphabetical' ? 'alphabetical' : 'last-read', 'navigation.setInProgressSortOrder');
      this.setSeriesSortOrder(mapped);
    }
  };
}
