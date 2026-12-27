/**
 * "What comes next?" for every reading list that holds a comic.
 */
module.exports = function attachNextRoute(router, deps) {
  const {
    requireAuth,
    dbAll,
    formatErrorMessage,
    checkComicAccess,
    getComicsDirectories,
    isAuthEnabled
  } = deps;

  // Access checks only apply to restricted users; answers are reused across lists.
  function createAccessFilter(user) {
    const restricted = isAuthEnabled?.() && user.role !== 'admin';
    if (!restricted) return async () => true;

    const rootFolders = getComicsDirectories();
    const answers = new Map();
    return async (row) => {
      if (!answers.has(row.comicId)) {
        answers.set(row.comicId, Boolean(await checkComicAccess({
          userId: user.userId,
          userRole: user.role || 'user',
          comicPath: row.path,
          publisher: row.publisher,
          series: row.series,
          rootFolders,
          comicId: row.comicId
        })));
      }
      return answers.get(row.comicId);
    };
  }

  router.get('/api/v1/reading-lists/next/:comicId', requireAuth, async (req, res) => {
    try {
      const { comicId } = req.params;
      // The inner join leaves out comics that are no longer in the library.
      const rows = await dbAll(
        `SELECT rl.id AS listId, rl.name AS listName, rli.comicId,
                c.name, c.path, c.publisher, c.series, ucs.updatedAt AS readAt
         FROM reading_lists rl
         JOIN reading_list_items rli ON rli.listId = rl.id
         JOIN comics c ON c.id = rli.comicId
         LEFT JOIN user_comic_status ucs
           ON ucs.comicId = rli.comicId AND ucs.userId = rl.userId AND ucs.lastReadPage > 0
         WHERE rl.userId = ?
           AND rl.id IN (SELECT listId FROM reading_list_items WHERE comicId = ?)
         ORDER BY rl.sortOrder ASC, rl.created DESC, rl.id, rli.sortOrder ASC, rli.addedAt ASC`,
        [req.user.userId, comicId]
      );

      const canOpen = createAccessFilter(req.user);
      const lists = new Map();
      for (const row of rows) {
        if (!(await canOpen(row))) continue;
        if (!lists.has(row.listId)) lists.set(row.listId, []);
        lists.get(row.listId).push(row);
      }

      const choices = [];
      for (const items of lists.values()) {
        const index = items.findIndex((item) => item.comicId === comicId);
        const next = index === -1 ? null : items[index + 1];
        if (!next) continue;
        // The open comic was just read in all of these lists, so it says nothing.
        const readTimes = items.filter((item) => item.comicId !== comicId).map((item) => item.readAt || 0);
        choices.push({
          lastReadAt: Math.max(...readTimes),
          choice: {
            listId: next.listId,
            listName: next.listName,
            position: index + 1,
            total: items.length,
            next: { id: next.comicId, name: next.name, publisher: next.publisher, series: next.series }
          }
        });
      }
      choices.sort((a, b) => b.lastReadAt - a.lastReadAt);

      res.json({ ok: true, choices: choices.map(({ choice }) => choice) });
    } catch (error) {
      res.status(500).json({
        message: formatErrorMessage(error, req, 'Failed to find the next comic')
      });
    }
  });
};
