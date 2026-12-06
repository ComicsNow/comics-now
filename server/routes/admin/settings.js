const fs = require('fs');
const path = require('path');
const { THUMBNAILS_DIRECTORY, GUIDED_VIEW_DIR } = require('../../constants');
const cryptoVault = require('../../utils/crypto-vault');

/**
 * Admin Settings Routes
 * @param {object} router 
 * @param {object} deps 
 */
module.exports = function attach(router, deps) {
  const {
    getLibraries,
    addLibrary,
    removeLibrary,
    saveSetting,
    scheduleNextScan,
    formatErrorMessage,
    validateScanInterval,
    validatePageCacheMaxMb,
    setPageCacheMaxMb,
    prunePageCache,
    validateApiKey,
    requireAdmin,
    dbAll,
    dbRun,
    log
  } = deps;

  // Which reference tables actually exist in this deployment's schema (cached).
  // Guards against "no such table" errors when a table isn't present.
  let _existingTables = null;
  async function existingTables() {
    if (_existingTables) return _existingTables;
    try {
      const rows = await dbAll("SELECT name FROM sqlite_master WHERE type = 'table'");
      _existingTables = new Set(rows.map(r => r.name));
    } catch {
      _existingTables = new Set();
    }
    return _existingTables;
  }

  async function runIfTable(tables, table, sql, params) {
    if (!tables.has(table)) return;
    try { await dbRun(sql, params); } catch (_) {}
  }

  // Delete one comic's on-disk artifacts and every DB reference to it.
  async function purgeComicRow(c) {
    try {
      const thumb = c.thumbnailPath
        ? path.join(THUMBNAILS_DIRECTORY, path.basename(c.thumbnailPath))
        : path.join(THUMBNAILS_DIRECTORY, `${c.id}.jpg`);
      if (fs.existsSync(thumb)) fs.unlinkSync(thumb);
    } catch (_) {}
    try {
      const gv = path.join(GUIDED_VIEW_DIR, `${c.id}.json`);
      if (fs.existsSync(gv)) fs.unlinkSync(gv);
    } catch (_) {}

    const id = c.id;
    const tables = await existingTables();
    // Only touch tables that exist (schema varies across deployments).
    await runIfTable(tables, 'progress', 'DELETE FROM progress WHERE comicId = ?', [id]);
    await runIfTable(tables, 'device_progress', 'DELETE FROM device_progress WHERE comicId = ?', [id]);
    await runIfTable(tables, 'reading_list_items', 'DELETE FROM reading_list_items WHERE comicId = ?', [id]);
    await runIfTable(tables, 'user_comic_status', 'DELETE FROM user_comic_status WHERE comicId = ?', [id]);
    await runIfTable(tables, 'user_bookmarks', 'DELETE FROM user_bookmarks WHERE comicId = ?', [id]);
    await runIfTable(tables, 'reading_mode_preferences', "DELETE FROM reading_mode_preferences WHERE targetId = ? AND preferenceType = 'comic'", [id]);
    await runIfTable(tables, 'user_library_access', "DELETE FROM user_library_access WHERE accessType = 'comic' AND accessValue = ?", [id]);
    await runIfTable(tables, 'comics', 'DELETE FROM comics WHERE id = ?', [id]);
  }

  const normRoot = (p) => String(p || '').replace(/[/\\]+$/, '');
  const isUnder = (comicPath, root) =>
    comicPath === root || comicPath.startsWith(root + '/') || comicPath.startsWith(root + '\\');

  /**
   * Purge every comic (and all its references) that lives under a library path.
   * Called when a library is removed so nothing is left orphaned in the DB.
   */
  async function purgeLibraryFromDb(libPath) {
    if (!dbAll || !dbRun) return 0;
    const root = normRoot(libPath);
    // Match the folder itself and anything beneath it (avoids matching sibling
    // dirs that merely share a name prefix, e.g. "/media/New" vs "/media/NewX").
    const comics = await dbAll(
      'SELECT id, thumbnailPath, guidedViewPath FROM comics WHERE path = ? OR path LIKE ? OR path LIKE ?',
      [root, `${root}/%`, `${root}\\%`]
    );
    for (const c of comics) await purgeComicRow(c);

    const tables = await existingTables();
    await runIfTable(tables, 'user_library_access', "DELETE FROM user_library_access WHERE accessType = 'root_folder' AND accessValue = ?", [root]);
    await runIfTable(tables, 'user_library_access', "DELETE FROM user_library_access WHERE accessType = 'folder' AND (accessValue = ? OR accessValue LIKE ?)", [root, `${root}/%`]);

    if (log && comics.length) log('INFO', 'LIBRARY', `Removed library ${root}: purged ${comics.length} comic(s) from DB`);
    return comics.length;
  }

  /**
   * Sweep the DB for comics whose path is under no configured library and not the
   * inbox (comicsLocation) — including rows with a missing/empty path — and delete
   * them. Keeps the library free of orphans (which otherwise break listing).
   */
  async function purgeOrphanedComics() {
    if (!dbAll || !dbRun) return 0;
    const getDirs = deps.getComicsDirectories;
    const roots = ((getDirs ? getDirs() : getLibraries().map(l => l.path)) || [])
      .map(normRoot).filter(Boolean);
    const all = await dbAll('SELECT id, path, thumbnailPath, guidedViewPath FROM comics', []);
    let removed = 0;
    for (const c of all) {
      const p = c.path || '';
      const known = p && roots.some(r => isUnder(p, r));
      if (!known) { await purgeComicRow(c); removed++; }
    }
    if (log && removed) log('INFO', 'LIBRARY', `Purged ${removed} orphaned comic(s) from DB`);
    return removed;
  }

  router.get('/api/v1/admin/libraries', requireAdmin, (req, res) => {
    try {
      res.json({ ok: true, libraries: getLibraries() });
    } catch (e) {
      res.status(500).json({ ok: false, message: formatErrorMessage(e, req, 'Failed to get libraries') });
    }
  });

  router.post('/api/v1/admin/libraries', requireAdmin, async (req, res) => {
    try {
      const { path, hierarchyMode } = req.body;
      if (!path) {
        return res.status(400).json({ ok: false, message: 'Path is required' });
      }
      const success = addLibrary(path, hierarchyMode || 'metadata');
      if (success) {
        res.json({ ok: true });
      } else {
        res.status(400).json({ ok: false, message: 'Failed to add library (invalid path or already exists)' });
      }
    } catch (e) {
      res.status(500).json({ ok: false, message: formatErrorMessage(e, req, 'Failed to add library') });
    }
  });

  router.delete('/api/v1/admin/libraries', requireAdmin, async (req, res) => {
    try {
      const { path } = req.body;
      if (!path) {
        return res.status(400).json({ ok: false, message: 'Path is required' });
      }
      const removedFromConfig = removeLibrary(path);
      // Purge this library's comics, then sweep any remaining orphans (comics no
      // longer under any configured library/inbox, incl. null-path rows).
      const purgedForLibrary = await purgeLibraryFromDb(path);
      const purgedOrphans = await purgeOrphanedComics();
      const totalPurged = purgedForLibrary + purgedOrphans;

      if (removedFromConfig || totalPurged > 0) {
        res.json({ ok: true, removedFromConfig, deletedComics: totalPurged });
      } else {
        res.status(400).json({ ok: false, message: 'Failed to remove library (path not found)' });
      }
    } catch (e) {
      res.status(500).json({ ok: false, message: formatErrorMessage(e, req, 'Failed to remove library') });
    }
  });

  router.post('/api/v1/settings', requireAdmin, async (req, res) => {
    try {
      const {
        interval = 5,
        apiKey = '',
        allowedFormats = 'cbz',
        autoConvertEnabled,
        autoConvertFormats,
        metadataStorage = 'sidecar',
        pageCacheMaxMb,
        deleteCbrAfterConversion,
        deletePdfAfterConversion,
        deleteEpubAfterConversion,
        readingOrdersIntervalDays,
        readingOrdersMode
      } = req.body || {};

      // Validate scan interval
      const parsedInterval = parseInt(interval, 10);
      const intervalToValidate = isNaN(parsedInterval) ? 5 : parsedInterval;
      const intervalValidation = validateScanInterval(intervalToValidate);
      if (!intervalValidation.valid) {
        return res.status(400).json({ ok: false, message: intervalValidation.error });
      }

      // Validate API key (skip validation when the masked placeholder is echoed back)
      const apiKeyIsMasked = cryptoVault.isMasked(apiKey);
      let sanitizedApiKey = '';
      if (!apiKeyIsMasked) {
        const apiKeyValidation = validateApiKey(apiKey);
        if (!apiKeyValidation.valid) {
          return res.status(400).json({ ok: false, message: apiKeyValidation.error });
        }
        sanitizedApiKey = apiKeyValidation.sanitized;
      }

      let sanitizedPageCacheMaxMb;
      if (pageCacheMaxMb !== undefined) {
        const pageCacheValidation = typeof validatePageCacheMaxMb === 'function'
          ? validatePageCacheMaxMb(pageCacheMaxMb)
          : { valid: false, error: 'Page cache limit is not available' };
        if (!pageCacheValidation.valid) {
          return res.status(400).json({ ok: false, message: pageCacheValidation.error });
        }
        sanitizedPageCacheMaxMb = pageCacheValidation.sanitized;
      }

      const minutes = intervalValidation.sanitized;

      const effectiveStorage = ['sidecar', 'db', 'archive'].includes(metadataStorage)
        ? metadataStorage
        : 'sidecar';

      deps.setScanIntervalMinutes(minutes);
      const savedFormats = deps.setAllowedFormats(allowedFormats) || allowedFormats;
      deps.setMetadataStorage(effectiveStorage);

      await saveSetting('scanInterval', minutes);
      await saveSetting('allowed_formats', savedFormats);
      await saveSetting('metadata_storage', effectiveStorage);

      if (autoConvertEnabled !== undefined) {
        const isEnabled = autoConvertEnabled === true || autoConvertEnabled === 'true' || autoConvertEnabled === 1 || autoConvertEnabled === '1';
        if (typeof deps.setAutoConvertEnabled === 'function') {
          deps.setAutoConvertEnabled(isEnabled);
        }
        await saveSetting('auto_convert_enabled', isEnabled);
      }

      if (autoConvertFormats !== undefined) {
        const savedAutoFormats = typeof deps.setAutoConvertFormats === 'function'
          ? deps.setAutoConvertFormats(autoConvertFormats)
          : (Array.isArray(autoConvertFormats) ? autoConvertFormats : []);
        await saveSetting('auto_convert_formats', savedAutoFormats);
      }

      if (deleteCbrAfterConversion !== undefined) {
        const shouldDeleteCbr =
          deleteCbrAfterConversion === true ||
          deleteCbrAfterConversion === 'true' ||
          deleteCbrAfterConversion === 'delete';
        if (typeof deps.setDeleteCbrAfterConversion === 'function') {
          deps.setDeleteCbrAfterConversion(shouldDeleteCbr);
        }
        await saveSetting('delete_cbr_after_conversion', shouldDeleteCbr);
      }

      if (deletePdfAfterConversion !== undefined) {
        const shouldDeletePdf =
          deletePdfAfterConversion === true ||
          deletePdfAfterConversion === 'true' ||
          deletePdfAfterConversion === 'delete';
        if (typeof deps.setDeletePdfAfterConversion === 'function') {
          deps.setDeletePdfAfterConversion(shouldDeletePdf);
        }
        await saveSetting('delete_pdf_after_conversion', shouldDeletePdf);
      }

      if (deleteEpubAfterConversion !== undefined) {
        const shouldDeleteEpub =
          deleteEpubAfterConversion === true ||
          deleteEpubAfterConversion === 'true' ||
          deleteEpubAfterConversion === 'delete';
        if (typeof deps.setDeleteEpubAfterConversion === 'function') {
          deps.setDeleteEpubAfterConversion(shouldDeleteEpub);
        }
        await saveSetting('delete_epub_after_conversion', shouldDeleteEpub);
      }

      if (sanitizedPageCacheMaxMb !== undefined) {
        if (typeof setPageCacheMaxMb === 'function') {
          setPageCacheMaxMb(sanitizedPageCacheMaxMb);
        }
        await saveSetting('pageCacheMaxMb', sanitizedPageCacheMaxMb);
        if (typeof prunePageCache === 'function') {
          await prunePageCache();
        }
      }

      if (apiKey !== undefined && !apiKeyIsMasked) {
        const encApiKey = cryptoVault.encrypt(sanitizedApiKey);
        deps.setComicVineApiKey(encApiKey);
        await saveSetting('comicVineApiKey', encApiKey);
      }

      if (readingOrdersIntervalDays !== undefined) {
        const numDays = Number(readingOrdersIntervalDays);
        const days = Number.isFinite(numDays) ? Math.max(0, Math.min(90, Math.round(numDays))) : 7;
        if (typeof deps.setReadingOrdersIntervalDays === 'function') {
          deps.setReadingOrdersIntervalDays(days);
        }
        await saveSetting('readingOrdersIntervalDays', days);
      }

      if (readingOrdersMode !== undefined) {
        const allowedModes = ['both', 'issues', 'collected'];
        const sanitizedMode = allowedModes.includes(readingOrdersMode) ? readingOrdersMode : 'both';
        if (typeof deps.setReadingOrdersMode === 'function') {
          deps.setReadingOrdersMode(sanitizedMode);
        }
        await saveSetting('readingOrdersMode', sanitizedMode);
      }

      scheduleNextScan();
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ message: formatErrorMessage(e, req, 'Failed to save settings') });
    }
  });
};
