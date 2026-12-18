/**
 * Shared database helpers for user reading list routes.
 */
const { computeDetailVersion } = require('./detail-version');

function createBatchInserter(dbRun, deps = {}) {
  const { dbGet, checkComicAccess, getComicsDirectories, isAuthEnabled } = deps || {};

  async function filterAccessibleItems(items, reqUser) {
    if (!items || items.length === 0) return [];
    const authOn = typeof isAuthEnabled === 'function' ? isAuthEnabled() : false;
    if (!authOn || !reqUser || reqUser.role === 'admin') return items;
    if (typeof dbGet !== 'function' || typeof checkComicAccess !== 'function') return items;

    const rootFolders = typeof getComicsDirectories === 'function' ? getComicsDirectories() : [];
    const accessible = [];
    for (const item of items) {
      const comic = await dbGet('SELECT id, path, publisher, series FROM comics WHERE id = ?', [item.comicId]);
      if (!comic) continue;
      const allowed = await checkComicAccess({
        userId: reqUser.userId,
        userRole: reqUser.role,
        comicPath: comic.path,
        publisher: comic.publisher,
        series: comic.series,
        rootFolders,
        comicId: comic.id
      });
      if (allowed) accessible.push(item);
    }
    return accessible;
  }

  return async function batchInsertReadingListItems(listId, items, ignoreDuplicates = true, reqUser = null) {
    const filteredItems = await filterAccessibleItems(items, reqUser);
    if (filteredItems.length === 0) return 0;

    const chunkSize = 125; // Safe limit for SQLite placeholders
    const insertType = ignoreDuplicates ? 'INSERT OR IGNORE' : 'INSERT';

    for (let i = 0; i < filteredItems.length; i += chunkSize) {
      const chunk = filteredItems.slice(i, i + chunkSize);
      const placeholders = [];
      const values = [];

      for (const item of chunk) {
        placeholders.push('(?, ?, ?, ?)');
        values.push(listId, item.comicId, item.addedAt, item.sortOrder);
      }

      if (placeholders.length > 0) {
        await dbRun(
          `${insertType} INTO reading_list_items (listId, comicId, addedAt, sortOrder) VALUES ${placeholders.join(', ')}`,
          values
        );
      }
    }

    return filteredItems.length;
  };
}

async function buildAccessibleReadingListSummaries({
  dbAll,
  checkComicAccess,
  getComicsDirectories,
  user
}) {
  const lists = await dbAll(
    `SELECT * FROM reading_lists WHERE userId = ? ORDER BY sortOrder ASC, created DESC`,
    [user.userId]
  );
  if (!lists || lists.length === 0) return [];

  const listIds = lists.map((l) => l.id);
  const placeholders = listIds.map(() => '?').join(',');
  const rows = await dbAll(
    `SELECT rli.listId, rli.comicId, rli.sortOrder, rli.addedAt,
            c.path, c.publisher, c.series, c.thumbnailPath,
            COALESCE(ucs.lastReadPage, 0) AS lastReadPage,
            COALESCE(ucs.totalPages, c.totalPages, 0) AS totalPages,
            COALESCE(ucs.totalPages, 0) AS userTotalPages
     FROM reading_list_items rli
     JOIN comics c ON rli.comicId = c.id
     LEFT JOIN user_comic_status ucs ON rli.comicId = ucs.comicId AND ucs.userId = ?
     WHERE rli.listId IN (${placeholders})
     ORDER BY rli.sortOrder ASC, rli.addedAt ASC`,
    [user.userId, ...listIds]
  );

  const rootFolders = typeof getComicsDirectories === 'function' ? getComicsDirectories() : [];
  const accessCache = new Map();
  const byList = new Map(lists.map((l) => [l.id, []]));

  for (const row of rows || []) {
    let allowed = accessCache.get(row.comicId);
    if (allowed === undefined) {
      allowed = Boolean(await checkComicAccess({
        userId: user.userId,
        userRole: user.role || 'user',
        comicPath: row.path,
        publisher: row.publisher,
        series: row.series,
        rootFolders,
        comicId: row.comicId
      }));
      accessCache.set(row.comicId, allowed);
    }
    if (allowed && byList.has(row.listId)) {
      byList.get(row.listId).push(row);
    }
  }

  return lists.map((list) => {
    const items = byList.get(list.id) || [];
    const seriesSet = new Set();
    const publisherSet = new Set();
    let thumbnailPath = null;
    let readComics = 0;
    let inProgressComics = 0;
    let unreadComics = 0;

    for (const item of items) {
      if (!thumbnailPath && item.thumbnailPath) thumbnailPath = item.thumbnailPath;
      if (item.series) seriesSet.add(item.series);
      if (item.publisher) publisherSet.add(item.publisher);
      const total = Number(item.totalPages) || 0;
      const last = Number(item.lastReadPage) || 0;
      if (total > 0 && last >= total - 1) readComics += 1;
      else if (last > 0) inProgressComics += 1;
      else unreadComics += 1;
    }

    const totalComics = items.length;
    return {
      ...list,
      thumbnailPath,
      seriesCount: seriesSet.size,
      totalComics,
      publishers: Array.from(publisherSet),
      readComics,
      inProgressComics,
      unreadComics,
      detailVersion: computeDetailVersion(list, items),
      progressPercent: totalComics > 0 ? Math.round((readComics / totalComics) * 100) : 0
    };
  });
}

async function filterReadingListDetailItems({
  rawItems,
  isAuthEnabled,
  checkComicAccess,
  getComicsDirectories,
  user
}) {
  const authOn = typeof isAuthEnabled === 'function' ? isAuthEnabled() : false;
  let items = rawItems || [];
  if (authOn && user?.role !== 'admin' && typeof checkComicAccess === 'function') {
    const rootFolders = typeof getComicsDirectories === 'function' ? getComicsDirectories() : [];
    const allowed = [];
    for (const item of items) {
      if (!item.path) continue;
      const ok = await checkComicAccess({
        userId: user.userId,
        userRole: user.role || 'user',
        comicPath: item.path,
        publisher: item.publisher,
        series: item.series,
        rootFolders,
        comicId: item.comicId
      });
      if (ok) allowed.push(item);
    }
    items = allowed;
  }
  return items.map(({ comicId, addedAt, sortOrder, lastReadPage, totalPages }) => ({
    comicId, addedAt, sortOrder, lastReadPage, totalPages
  }));
}

async function fetchReadingListSummaries({ dbAll, userId }) {
  const listsWithStats = await dbAll(
    `SELECT 
        rl.*,
        (SELECT c2.thumbnailPath 
         FROM reading_list_items rli2 
         JOIN comics c2 ON rli2.comicId = c2.id 
         WHERE rli2.listId = rl.id AND c2.thumbnailPath IS NOT NULL AND c2.thumbnailPath != '' 
         ORDER BY rli2.sortOrder ASC LIMIT 1) AS thumbnailPath,
        COUNT(DISTINCT c.series) as seriesCount,
        COUNT(rli.comicId) as totalComics,
        GROUP_CONCAT(DISTINCT c.publisher) as publishers,
        SUM(CASE WHEN ucs.lastReadPage >= ucs.totalPages - 1 AND ucs.totalPages > 0 THEN 1 ELSE 0 END) as readComics,
        SUM(CASE WHEN ucs.lastReadPage > 0 AND ucs.lastReadPage < ucs.totalPages - 1 THEN 1 ELSE 0 END) as inProgressComics,
        SUM(CASE WHEN rli.comicId IS NOT NULL AND (ucs.comicId IS NULL OR (ucs.lastReadPage = 0)) THEN 1 ELSE 0 END) as unreadComics
     FROM reading_lists rl
     LEFT JOIN reading_list_items rli ON rl.id = rli.listId
     LEFT JOIN comics c ON rli.comicId = c.id
     LEFT JOIN user_comic_status ucs ON rli.comicId = ucs.comicId AND ucs.userId = rl.userId
     WHERE rl.userId = ?
     GROUP BY rl.id
     ORDER BY rl.sortOrder ASC, rl.created DESC`,
    [userId]
  );

  return listsWithStats.map((list) => ({
    ...list,
    publishers: list.publishers ? list.publishers.split(',').filter(Boolean) : [],
    progressPercent: list.totalComics > 0 ? Math.round((list.readComics / list.totalComics) * 100) : 0,
    seriesCount: list.seriesCount || 0,
    thumbnailPath: list.thumbnailPath || null
  }));
}

module.exports = {
  createBatchInserter,
  buildAccessibleReadingListSummaries,
  filterReadingListDetailItems,
  fetchReadingListSummaries
};
