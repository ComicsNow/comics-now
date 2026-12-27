/**
 * End of Comic Navigation
 * Handles navigation to next comic in series or reading list when reaching the end
 */
import { state, global as canonicalGlobal } from '../globals.js';
import { getNextComicInStoryArc, renderStoryArcPrompt } from './end-story-arc.js';
import { fetchReadingListChoices, pickReadingListChoice, renderReadingListChooser } from './end-reading-list.js';

const global = typeof canonicalGlobal !== 'undefined' ? canonicalGlobal : new Proxy(typeof window !== 'undefined' ? window : globalThis, {
  get: (t, p) => (typeof state !== 'undefined' && p in state) ? state[p] : t[p],
  set: (t, p, v) => { if (typeof state !== 'undefined') state[p] = v; try { t[p] = v; } catch {} return true; }
});

function isOfflineSession() {
  return (typeof navigator !== 'undefined' && navigator.onLine === false)
    || global.isAppOnline?.() === false;
}

async function fetchWithTimeout(url, ms = 2000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller && typeof setTimeout === 'function'
    ? setTimeout(() => controller.abort(), ms)
    : null;
  try {
    return await fetch(url, controller ? { signal: controller.signal } : undefined);
  } finally {
    if (timeoutId !== null && typeof clearTimeout === 'function') clearTimeout(timeoutId);
  }
}

function withTimeout(promise, ms, fallback = null) {
  if (typeof setTimeout !== 'function') return promise;
  let timerId = null;
  const timeoutPromise = new Promise((resolve) => {
    timerId = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([
    Promise.resolve(promise).finally(() => {
      if (timerId !== null && typeof clearTimeout === 'function') clearTimeout(timerId);
    }),
    timeoutPromise
  ]);
}

  /**
   * Find which library/publisher/series a comic lives under, by scanning the in-memory library.
   * Used as a fallback when the user reached the comic without a drill-in context (e.g. from
   * a smart-filter list, search, etc.).
   */
  function locateComicInLibrary(comicId) {
    if (!global.library || comicId == null) return null;
    for (const rootFolder of Object.keys(global.library)) {
      const publishers = global.library[rootFolder]?.publishers || {};
      for (const publisher of Object.keys(publishers)) {
        const seriesEntries = publishers[publisher]?.series || {};
        for (const series of Object.keys(seriesEntries)) {
          const comics = seriesEntries[series];
          if (Array.isArray(comics) && comics.some(c => c && c.id === comicId)) {
            return { rootFolder, publisher, series };
          }
        }
      }
    }
    return null;
  }

  /**
   * Get the next comic in the current series.
   * Works regardless of how the user reached this comic — uses viewerReturnContext when
   * available, otherwise locates the comic in the library by ID.
   * Lives side-by-side with reading list navigation.
   * @returns {Object|null} Next comic object or null if at end of series / unavailable.
   */
  async function getNextComicInSeries() {
    const currentComic = global.currentComic;
    if (!currentComic) return null;

    let rootFolder = global.viewerReturnContext?.rootFolder || currentComic.rootFolder || null;
    let publisher = global.viewerReturnContext?.publisher || currentComic.publisher || null;
    let series = global.viewerReturnContext?.series || currentComic.series || null;

    if (!rootFolder || !publisher || !series) {
      const found = locateComicInLibrary(currentComic.id);
      if (found) {
        rootFolder = rootFolder || found.rootFolder;
        publisher = publisher || found.publisher;
        series = series || found.series;
      }
    }

    if (!series) return null;

    try {
      const seriesComics = await global.getSeriesComics?.(rootFolder, publisher, series);
      if (!Array.isArray(seriesComics) || seriesComics.length === 0) return null;

      const currentIndex = seriesComics.findIndex(comic => comic && String(comic.id) === String(currentComic.id));
      if (currentIndex === -1) return null;

      const nextIndex = currentIndex + 1;
      if (nextIndex >= seriesComics.length) return null;

      return seriesComics[nextIndex];
    } catch (error) {
      console.error('[End Nav] Error getting next comic in series:', error);
      return null;
    }
  }

  /**
   * Work out what follows the current comic across the reading lists holding it.
   * @returns {Promise<{comic: Object|null, options: Object, alternatives: Array}>}
   */
  async function resolveReadingListNext() {
    const currentComic = global.currentComic;
    if (!currentComic) return { comic: null, options: {}, alternatives: [] };

    if (!isOfflineSession()) {
      const baseUrl = global.API_BASE_URL || '';
      const choices = await fetchReadingListChoices(currentComic.id, path => fetchWithTimeout(`${baseUrl}${path}`, 2000));
      if (choices) {
        const { choice, options, alternatives } = pickReadingListChoice(choices, global.viewerReturnContext?.readingListId || null);
        const comic = choice ? { ...(global.getComicById?.(choice.next.id) || choice.next) } : null;
        if (comic && options.readingListId) comic._readingListContext = options;
        return { comic, options, alternatives };
      }
    }

    const comic = await getNextFromListDetails(currentComic);
    return { comic, options: comic?._readingListContext || {}, alternatives: [] };
  }

  /**
   * Get the next comic in the current reading list.
   * @returns {Promise<Object|null>} Null at the end of the list, or when the reader has to choose a list
   */
  async function getNextComicInReadingList() {
    return (await resolveReadingListNext()).comic;
  }

  /**
   * Fallback for offline reading and failed lookups: follow the list the comic
   * was opened from, using its (cached) details.
   */
  async function getNextFromListDetails(currentComic) {
    const readingListId = global.viewerReturnContext?.readingListId || null;
    const readingListName = global.viewerReturnContext?.readingListName || null;
    if (!readingListId) return null;

    try {
      // Fetch fresh reading list details to always follow real-time sort order
      let details = null;
      if (global.ReadingLists?.getReadingListDetails) {
        details = await global.ReadingLists.getReadingListDetails(readingListId);
      } else {
        const baseUrl = typeof window !== 'undefined' && window.getBaseUrl ? window.getBaseUrl() : '';
        const response = await fetchWithTimeout(`${baseUrl}/api/v1/reading-lists/${readingListId}`, 2000);
        if (response.ok) {
          details = await response.json();
        }
      }

      if (!details || !details.items || !Array.isArray(details.items) || details.items.length === 0) {
        return null;
      }

      // Find current comic index in reading list (items are sorted by sortOrder ASC)
      const currentIndex = details.items.findIndex(item => String(item.comicId) === String(currentComic.id));
      if (currentIndex === -1) {
        return null;
      }

      // Get next comic
      const nextIndex = currentIndex + 1;
      if (nextIndex >= details.items.length) {
        return null;
      }

      const nextItem = details.items[nextIndex];

      // Get the full comic object from library or fallback offline/API fetch
      let nextComic = global.getComicById?.(nextItem.comicId);
      if (!nextComic && typeof global.getOfflineComicRecordById === 'function') {
        try {
          const rec = await global.getOfflineComicRecordById(nextItem.comicId);
          if (rec && rec.comicInfo) {
            nextComic = rec.comicInfo;
          }
        } catch (e) {}
      }
      if (!nextComic) {
        try {
          const baseUrl = typeof window !== 'undefined' && window.getBaseUrl ? window.getBaseUrl() : '';
          const cResp = await fetchWithTimeout(`${baseUrl}/api/comics/${nextItem.comicId}`, 2000);
          if (cResp.ok) {
            nextComic = await cResp.json();
          }
        } catch (e) {}
      }

      if (!nextComic) {
        nextComic = { id: nextItem.comicId, name: nextItem.name || 'Next Comic' };
      }

      nextComic._readingListContext = {
        readingListId,
        readingListName: readingListName || details.list?.name || 'Reading List'
      };

      return nextComic;
    } catch (error) {
      console.error('[End Nav] Error getting next comic in reading list:', error);
      return null;
    }
  }

  /**
   * Navigate to the next comic
   * @param {Object} comic - The comic to navigate to
   * @param {Object} options - Navigation options (readingListId, etc.)
   */
  async function navigateToNextComic(comic, options = {}) {
    if (!comic) {
      console.error('[End Nav] No comic provided');
      return;
    }

    if (typeof global.openComicViewer !== 'function') {
      console.error('[End Nav] openComicViewer function not available');
      return;
    }

    try {
      // Open the comic with the same context (reading list if applicable)
      await global.openComicViewer(comic, options);
    } catch (error) {
      console.error('[End Nav] Error navigating to next comic:', error);
    }
  }

  /**
   * Updates the end-of-comic navigation UI visibility and click handlers
   * based on the current page index.
   * Both Next in Series and Next in Reading List live side-by-side.
   */
  async function updateEndOfComicNavigation() {
    const nav = document.getElementById('end-of-comic-navigation');
    const seriesBtn = document.getElementById('next-in-series-btn');
    const readingListBtn = document.getElementById('next-in-reading-list-btn');

    const fsNav = document.getElementById('fullscreen-end-of-comic-navigation');
    const fsSeriesBtn = document.getElementById('fullscreen-next-in-series-btn');
    const fsReadingListBtn = document.getElementById('fullscreen-next-in-reading-list-btn');

    const isLastPage = global.currentPageIndex === (global.getPageCounterTotal?.() - 1);

    if (!isLastPage) {
      nav?.classList.add('hidden');
      fsNav?.classList.add('hidden');
      return;
    }

    const getNextArc = typeof getNextComicInStoryArc !== 'undefined' ? getNextComicInStoryArc : async () => null;
    const renderArc = typeof renderStoryArcPrompt !== 'undefined' ? renderStoryArcPrompt : () => {};
    const offline = isOfflineSession();

    const comicAtStart = global.currentComic;
    const noList = { comic: null, options: {}, alternatives: [] };
    const [listNext, nextInSeries, arcContinuity] = await Promise.all([
      offline ? Promise.resolve(noList) : withTimeout(resolveReadingListNext(), 2500, noList),
      getNextComicInSeries(),
      offline ? Promise.resolve(null) : withTimeout(getNextArc(global.currentComic), 2500, null)
    ]);

    // The reader moved on while we were looking.
    if (global.currentComic !== comicAtStart) return;

    const { comic: nextInList, options: listNavOptions, alternatives } = listNext;
    if (!nextInList && alternatives.length === 0 && !nextInSeries && !arcContinuity) {
      nav?.classList.add('hidden');
      fsNav?.classList.add('hidden');
      return;
    }

    nav?.classList.remove('hidden');
    fsNav?.classList.remove('hidden');

    renderArc(nav, arcContinuity, (comicId) => {
      const nextComic = global.getComicById?.(comicId);
      if (nextComic) navigateToNextComic(nextComic);
    });

    // Next in Series button
    if (nextInSeries) {
      if (seriesBtn) {
        seriesBtn.classList.remove('hidden');
        seriesBtn.onclick = () => navigateToNextComic(nextInSeries);
      }
      if (fsSeriesBtn) {
        fsSeriesBtn.classList.remove('hidden');
        fsSeriesBtn.onclick = () => navigateToNextComic(nextInSeries);
      }
    } else {
      if (seriesBtn) seriesBtn.classList.add('hidden');
      if (fsSeriesBtn) fsSeriesBtn.classList.add('hidden');
    }

    // Next in Reading List button (lives side-by-side with Next in Series)
    const cameFromList = Boolean(global.viewerReturnContext?.readingListId);
    const mustChoose = !nextInList && !cameFromList && alternatives.length > 0;
    for (const [panel, button] of [[nav, readingListBtn], [fsNav, fsReadingListBtn]]) {
      if (!panel || !button) continue;
      const toggleChooser = renderReadingListChooser(panel, {
        alternatives,
        showLink: cameFromList && alternatives.length > 0,
        getTitle: getNextComicTitle,
        onPick: (choice, options) => navigateToNextComic(global.getComicById?.(choice.next.id) || choice.next, options)
      });
      button.classList.toggle('hidden', !nextInList && !mustChoose);
      button.onclick = mustChoose ? toggleChooser : () => navigateToNextComic(nextInList, listNavOptions);
    }
  }

  function getNextComicTitle(next) {
    const comic = global.getComicById?.(next.id) || next;
    return global.applyDisplayInfoToComic?.(comic)?.displayTitle || comic.name;
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('reading-list-reordered', () => {
      const isLastPage = global.currentPageIndex === (global.getPageCounterTotal?.() - 1);
      if (isLastPage) {
        updateEndOfComicNavigation();
      }
    });
  }

  // Expose functions globally
  global.EndNavigation = {
    getNextComicInSeries,
    getNextComicInReadingList,
    navigateToNextComic,
    updateEndOfComicNavigation
  };

  // Also expose directly to window for easier access
  Object.assign(global, {
    getNextComicInSeries,
    getNextComicInReadingList,
    navigateToNextComic,
    updateEndOfComicNavigation
  });

export {
  locateComicInLibrary,
  getNextComicInSeries,
  getNextComicInReadingList,
  navigateToNextComic,
  updateEndOfComicNavigation
};

state.EndNavigation = global.EndNavigation;
state.getNextComicInSeries = getNextComicInSeries;
state.getNextComicInReadingList = getNextComicInReadingList;
state.navigateToNextComic = navigateToNextComic;
state.updateEndOfComicNavigation = updateEndOfComicNavigation;

if (typeof window !== 'undefined') {
  window.EndNavigation = global.EndNavigation;
  window.getNextComicInSeries = getNextComicInSeries;
  window.getNextComicInReadingList = getNextComicInReadingList;
  window.navigateToNextComic = navigateToNextComic;
  window.updateEndOfComicNavigation = updateEndOfComicNavigation;
}
