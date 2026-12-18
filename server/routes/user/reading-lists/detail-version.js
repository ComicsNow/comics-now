const crypto = require('crypto');

/**
 * Fingerprint of everything the detail response of a reading list contains:
 * the list itself, its comics, their order and this user's progress. The app
 * keeps a copy of each list for offline use and compares fingerprints to
 * download only the lists that changed.
 *
 * It is computed from the data rather than taken from reading_lists.updated,
 * because reading progress and curation jobs do not touch that column.
 */
function computeDetailVersion(list, items) {
  const rows = items
    .map((item) => [
      Number(item.sortOrder) || 0,
      String(item.comicId),
      Number(item.addedAt) || 0,
      Number(item.lastReadPage) || 0,
      Number(item.userTotalPages ?? item.totalPages) || 0
    ])
    .sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
  const content = [list.name, list.description || '', list.sortOrder, list.updated, rows];
  return crypto.createHash('sha1').update(JSON.stringify(content)).digest('hex');
}

/** Add detailVersion to each list summary of a user who can see every comic. */
async function withDetailVersions({ dbAll, userId, lists }) {
  const rows = await dbAll(
    `SELECT rli.listId, rli.comicId, rli.addedAt, rli.sortOrder, ucs.lastReadPage, ucs.totalPages
     FROM reading_lists rl
     JOIN reading_list_items rli ON rli.listId = rl.id
     LEFT JOIN user_comic_status ucs ON rli.comicId = ucs.comicId AND ucs.userId = rl.userId
     WHERE rl.userId = ?`,
    [userId]
  );
  const byList = new Map(lists.map((list) => [list.id, []]));
  for (const row of rows || []) byList.get(row.listId)?.push(row);
  return lists.map((list) => ({ ...list, detailVersion: computeDetailVersion(list, byList.get(list.id)) }));
}

module.exports = { computeDetailVersion, withDetailVersions };
