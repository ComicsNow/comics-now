const db = require('./db');
const { log } = require('./logger');
const {
  setScanIntervalMinutes,
  setPageCacheMaxMb,
  setComicVineApiKey,
  setCtScheduleMinutes,
  setAllowedFormats,
  setAutoConvertEnabled,
  setAutoConvertFormats,
  setDeleteCbrAfterConversion,
  setDeletePdfAfterConversion,
  setDeleteEpubAfterConversion,
  setMetadataStorage,
  setTaggerMode,
  setTaggerServiceUrl,
  setTaggerLowerThreshold,
  setTaggerUpperThreshold,
  setTaggerEnabledSources,
  setMetronUser,
  setMetronPassword,
  setGcdUser,
  setGcdPassword,
  setGoogleBooksApiKey,
  setHardcoverApiKey,
  setNamingRules,
  setFolderRules,
  setGeminiApiKey,
  setGeminiModel,
  setGeminiCoverMatchEnabled,
  setGeminiCoverDailyCap,
  setGeminiTermsAccepted,
  setReadingOrdersIntervalDays,
  setReadingOrdersMode
} = require('./config');

async function loadSettings() {
  try {
    const rows = await db.dbAll('SELECT key, value FROM settings');
    if (!rows) {
      return;
    }
    for (const row of rows) {
      if (row.key === 'scanInterval') {
        let raw;
        try {
          raw = JSON.parse(row.value);
        } catch {
          raw = row.value;
        }
        setScanIntervalMinutes(raw, true);
      }
      if (row.key === 'pageCacheMaxMb') {
        let raw;
        try {
          raw = JSON.parse(row.value);
        } catch {
          raw = row.value;
        }
        setPageCacheMaxMb(raw, true);
      }
      if (row.key === 'comicVineApiKey') {
        try {
          setComicVineApiKey(JSON.parse(row.value), true);
        } catch {
          setComicVineApiKey(row.value, true);
        }
      }
      if (row.key === 'ctScheduleMinutes') {
        let rawMinutes;
        try {
          rawMinutes = JSON.parse(row.value);
        } catch {
          rawMinutes = row.value;
        }
        setCtScheduleMinutes(rawMinutes, true);
      }
      if (row.key === 'allowed_formats') {
        try {
          setAllowedFormats(JSON.parse(row.value), true);
        } catch {
          setAllowedFormats(row.value, true);
        }
      }
      if (row.key === 'auto_convert_enabled') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setAutoConvertEnabled(val, true);
      }
      if (row.key === 'auto_convert_formats') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setAutoConvertFormats(val, true);
      }
      if (row.key === 'delete_cbr_after_conversion') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setDeleteCbrAfterConversion(val, true);
      }
      if (row.key === 'delete_pdf_after_conversion') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setDeletePdfAfterConversion(val, true);
      }
      if (row.key === 'delete_epub_after_conversion') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setDeleteEpubAfterConversion(val, true);
      }
      if (row.key === 'metadata_storage') {
        try {
          setMetadataStorage(JSON.parse(row.value), true);
        } catch {
          setMetadataStorage(row.value, true);
        }
      }
      if (row.key === 'taggerMode') {
        try {
          setTaggerMode(JSON.parse(row.value), true);
        } catch {
          setTaggerMode(row.value, true);
        }
      }
      if (row.key === 'taggerServiceUrl') {
        try {
          setTaggerServiceUrl(JSON.parse(row.value), true);
        } catch {
          setTaggerServiceUrl(row.value, true);
        }
      }
      if (row.key === 'taggerLowerThreshold') {
        const val = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
        setTaggerLowerThreshold(val, true);
      }
      if (row.key === 'taggerUpperThreshold') {
        const val = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
        setTaggerUpperThreshold(val, true);
      }
      if (row.key === 'taggerEnabledSources') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setTaggerEnabledSources(val, true);
      }
      if (row.key === 'metronUser') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setMetronUser(val, true);
      }
      if (row.key === 'metronPassword') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setMetronPassword(val, true);
      }
      if (row.key === 'gcdUser') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setGcdUser(val, true);
      }
      if (row.key === 'gcdPassword') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setGcdPassword(val, true);
      }
      if (row.key === 'googleBooksApiKey') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setGoogleBooksApiKey(val, true);
      }
      if (row.key === 'hardcoverApiKey') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setHardcoverApiKey(val, true);
      }
      if (row.key === 'namingRules') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setNamingRules(val, true);
      }
      if (row.key === 'folderRules') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setFolderRules(val, true);
      }
      if (row.key === 'geminiApiKey') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setGeminiApiKey(val, true);
      }
      if (row.key === 'geminiModel') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setGeminiModel(val, true);
      }
      if (row.key === 'geminiCoverMatchEnabled') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setGeminiCoverMatchEnabled(val !== false && val !== 'false', true);
      }
      if (row.key === 'geminiCoverDailyCap') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setGeminiCoverDailyCap(val, true);
      }
      if (row.key === 'geminiTermsAccepted') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setGeminiTermsAccepted(val === true || val === 'true', true);
      }
      if (row.key === 'readingOrdersIntervalDays') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setReadingOrdersIntervalDays(val, true);
      }
      if (row.key === 'readingOrdersMode') {
        let val;
        try { val = JSON.parse(row.value); } catch { val = row.value; }
        setReadingOrdersMode(val, true);
      }
    }
    log('INFO', 'SERVER', 'Settings loaded from DB.');
  } catch (err) {
    log('ERROR', 'DB', `Load settings failed: ${err.message}`);
  }
}

async function saveSetting(key, value) {
  try {
    await db.dbRun('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
  } catch (err) {
    log('ERROR', 'DB', `Save setting '${key}' failed: ${err.message}`);
    throw err;
  }
}

module.exports = {
  loadSettings,
  saveSetting
};
