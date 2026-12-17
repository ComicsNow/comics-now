import { state } from '../../globals.js';
import { getComicPublishedDate } from './series-sort.js';

const KNOWN_SORT_ORDERS = new Set(['last-read', 'name', 'alphabetical', 'date', 'date-asc', 'date-desc']);

/**
 * Normalize a sort order value to 'last-read' | 'name' | 'date-asc' | 'date-desc'.
 * @param {string} order
 * @returns {'last-read'|'name'|'date-asc'|'date-desc'}
 */
export function normalizeSortOrder(order) {
  if (!order) return 'last-read';
  const o = String(order).toLowerCase();
  if (o === 'name' || o === 'alphabetical') return 'name';
  if (o === 'date' || o === 'date-asc') return 'date-asc';
  if (o === 'date-desc') return 'date-desc';
  if (o === 'last-read') return 'last-read';
  return 'last-read';
}

/**
 * Legacy helper retained for compatibility with callers normalizing in-progress sort order.
 * @param {string} order
 * @returns {'last-read'|'alphabetical'}
 */
export function normalizeInProgressSortOrder(order) {
  return (order === 'alphabetical' || order === 'name') ? 'alphabetical' : 'last-read';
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
 * Sort comics by unified order ('last-read' | 'name' | 'date-asc' | 'date-desc').
 * Returns a new array without mutating the input.
 * @param {Array<Object>} comics
 * @param {string} [order]
 * @returns {Array<Object>}
 */
export function sortComicsByOrder(comics, order = state.seriesSortOrder) {
  if (!Array.isArray(comics) || comics.length <= 1) {
    return Array.isArray(comics) ? [...comics] : [];
  }

  const normalized = normalizeSortOrder(order);
  return [...comics].sort((a, b) => {
    if (normalized === 'last-read') {
      const tsA = getComicLastReadTimestamp(a);
      const tsB = getComicLastReadTimestamp(b);
      if (tsA !== tsB) return tsB - tsA;
    } else if (normalized === 'date-asc' || normalized === 'date-desc') {
      const keyA = getComicPublishedDate(a)?.sortKey ?? null;
      const keyB = getComicPublishedDate(b)?.sortKey ?? null;
      if (keyA !== null && keyB !== null) {
        if (keyA !== keyB) {
          return normalized === 'date-desc' ? keyB - keyA : keyA - keyB;
        }
      } else if (keyA !== null) {
        return -1;
      } else if (keyB !== null) {
        return 1;
      }
    }
    const titleA = getComicSortTitle(a);
    const titleB = getComicSortTitle(b);
    return titleA.localeCompare(titleB, undefined, { numeric: true, sensitivity: 'base' });
  });
}

/**
 * Sort comics using unified order (legacy name preserved for compatibility).
 * @param {Array<Object>} comics
 * @param {string} [order]
 * @returns {Array<Object>}
 */
export function sortInProgressComics(comics, order = state.seriesSortOrder) {
  return sortComicsByOrder(comics, order);
}

/**
 * Return the most recent last-read timestamp among a collection of comics.
 * @param {Array<Object>} comics
 * @returns {number}
 */
export function getMaxComicLastReadTimestamp(comics) {
  if (!Array.isArray(comics) || comics.length === 0) return 0;
  let maxTs = 0;
  for (const comic of comics) {
    const ts = getComicLastReadTimestamp(comic);
    if (ts > maxTs) maxTs = ts;
  }
  return maxTs;
}

function getPublisherDateKey(comics, isDesc) {
  if (!Array.isArray(comics) || comics.length === 0) return null;
  let best = null;
  for (const comic of comics) {
    const key = getComicPublishedDate(comic)?.sortKey ?? null;
    if (key === null) continue;
    if (best === null || (isDesc ? key > best : key < best)) {
      best = key;
    }
  }
  return best;
}

/**
 * Sort publisher names by unified sort order ('last-read' | 'name' | 'date-asc' | 'date-desc').
 * Accepts either (publishersToShow, order) or legacy (publishersToShow, filter, order).
 * @param {Object} publishersToShow
 * @param {string} [orderOrFilter]
 * @param {string} [maybeOrder]
 * @returns {Array<string>}
 */
export function sortPublisherNames(publishersToShow, orderOrFilter, maybeOrder) {
  let rawOrder = state.seriesSortOrder;
  if (maybeOrder !== undefined) {
    rawOrder = maybeOrder;
  } else if (orderOrFilter !== undefined && KNOWN_SORT_ORDERS.has(String(orderOrFilter).toLowerCase())) {
    rawOrder = orderOrFilter;
  }

  const normalized = normalizeSortOrder(rawOrder);
  return Object.keys(publishersToShow || {}).sort((a, b) => {
    if (normalized === 'last-read') {
      const comicsA = Object.values(publishersToShow[a]?.series || {}).flat();
      const comicsB = Object.values(publishersToShow[b]?.series || {}).flat();
      const tsA = getMaxComicLastReadTimestamp(comicsA);
      const tsB = getMaxComicLastReadTimestamp(comicsB);
      if (tsA !== tsB) return tsB - tsA;
    } else if (normalized === 'date-asc' || normalized === 'date-desc') {
      const isDesc = normalized === 'date-desc';
      const comicsA = Object.values(publishersToShow[a]?.series || {}).flat();
      const comicsB = Object.values(publishersToShow[b]?.series || {}).flat();
      const keyA = getPublisherDateKey(comicsA, isDesc);
      const keyB = getPublisherDateKey(comicsB, isDesc);
      if (keyA !== null && keyB !== null) {
        if (keyA !== keyB) return isDesc ? keyB - keyA : keyA - keyB;
      } else if (keyA !== null) {
        return -1;
      } else if (keyB !== null) {
        return 1;
      }
    }
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  });
}
