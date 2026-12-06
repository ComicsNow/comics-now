const nodePath = require('path');

function escapeLikePattern(value) {
  return String(value || '').replace(/[\\%_]/g, '\\$&');
}

/**
 * Per-library reading preference routes (/api/v1/user/library-preferences).
 * Returns redacted lib_X identifiers rather than raw server filesystem paths.
 */
module.exports = function attachLibraryPreferencesRoutes(router, deps) {
  const {
    dbGet,
    dbRun,
    log,
    formatErrorMessage,
    requireAuth,
    setReadingPreference,
    getComicsDirectories,
    getLibraryIdFromPath,
    resolvePath
  } = deps;

  // GET /api/v1/user/library-preferences
  router.get('/api/v1/user/library-preferences', requireAuth, async (req, res) => {
    try {
      const userId = req.user?.userId || 'default-user';
      const directories = getComicsDirectories();
      const results = [];

      for (let i = 0; i < directories.length; i++) {
        const dir = directories[i];
        let pref;
        if (userId && userId !== 'default-user') {
          pref = await dbGet(
            `SELECT mangaMode, continuousMode FROM user_reading_preferences
             WHERE userId IN (?, 'default-user') AND preferenceType = 'library' AND targetId = ?
             ORDER BY CASE WHEN userId = ? THEN 1 ELSE 0 END DESC
             LIMIT 1`,
            [userId, dir, userId]
          );
        } else {
          pref = await dbGet(
            `SELECT mangaMode, continuousMode FROM user_reading_preferences
             WHERE userId = ? AND preferenceType = 'library' AND targetId = ?`,
            [userId, dir]
          );
        }

        const libId = (typeof getLibraryIdFromPath === 'function' && getLibraryIdFromPath(dir)) || `lib_${i}`;
        results.push({
          path: libId,
          name: nodePath.basename(dir) || libId,
          mangaMode: pref ? (pref.mangaMode === 1) : false,
          continuousMode: pref ? (pref.continuousMode === 1) : false
        });
      }

      res.json({ ok: true, preferences: results });
    } catch (e) {
      log('ERROR', 'READING_PREFS', `Failed to get library preferences: ${e.message}`);
      res.status(500).json({ ok: false, message: formatErrorMessage(e, req, 'Failed to get library preferences') });
    }
  });

  // POST /api/v1/user/library-preferences
  router.post('/api/v1/user/library-preferences', requireAuth, async (req, res) => {
    try {
      const { path: rawPathInput, mangaMode, continuousMode } = req.body;
      if (!rawPathInput || typeof rawPathInput !== 'string') {
        return res.status(400).json({ ok: false, message: 'Bad request: path is required' });
      }
      const resolvedInput = typeof resolvePath === 'function' ? resolvePath(rawPathInput) : rawPathInput;
      const targetPath = resolvedInput || rawPathInput;
      const normPath = targetPath.replace(/\\/g, '/').replace(/\/+$/, '');
      if (!normPath || normPath.includes('\0') || normPath.split('/').includes('..')) {
        return res.status(403).json({ ok: false, message: 'Forbidden: Invalid library path' });
      }
      const roots = typeof getComicsDirectories === 'function' ? (getComicsDirectories() || []) : [];
      if (roots.length > 0 && !roots.some((r) => {
        const nr = String(r || '').replace(/\\/g, '/').replace(/\/+$/, '');
        return nr && (normPath === nr || normPath.startsWith(`${nr}/`));
      })) {
        return res.status(403).json({ ok: false, message: 'Forbidden: Invalid library path' });
      }

      const userId = req.user?.userId || 'default-user';

      // Update the library preference
      await setReadingPreference(userId, 'library', targetPath, mangaMode, continuousMode);

      const likePrefix = escapeLikePattern(
        targetPath.endsWith(nodePath.sep) ? targetPath : `${targetPath}${nodePath.sep}`
      );

      // Clear specific overrides within that library path using subqueries
      await dbRun(
        `DELETE FROM user_reading_preferences 
         WHERE userId = ? AND preferenceType = 'comic' 
         AND targetId IN (SELECT id FROM comics WHERE path = ? OR path LIKE ? || '%' ESCAPE '\\')`,
        [userId, targetPath, likePrefix]
      );

      await dbRun(
        `DELETE FROM user_reading_preferences 
         WHERE userId = ? AND preferenceType = 'series' 
         AND targetId IN (SELECT DISTINCT series FROM comics WHERE (path = ? OR path LIKE ? || '%' ESCAPE '\\') AND series IS NOT NULL)`,
        [userId, targetPath, likePrefix]
      );

      await dbRun(
        `DELETE FROM user_reading_preferences 
         WHERE userId = ? AND preferenceType = 'publisher' 
         AND targetId IN (SELECT DISTINCT publisher FROM comics WHERE (path = ? OR path LIKE ? || '%' ESCAPE '\\') AND publisher IS NOT NULL)`,
        [userId, targetPath, likePrefix]
      );

      log('INFO', 'READING_PREFS', `User ${userId} set library ${rawPathInput} preferences (m:${mangaMode}, c:${continuousMode}) and cleared overrides`);

      res.json({ ok: true });
    } catch (e) {
      log('ERROR', 'READING_PREFS', `Failed to set library preferences: ${e.message}`);
      res.status(500).json({ ok: false, message: formatErrorMessage(e, req, 'Failed to set library preferences') });
    }
  });
};
