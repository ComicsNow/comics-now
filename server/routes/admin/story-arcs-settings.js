/**
 * Admin Story Arcs Settings Route
 *
 * Partial-update endpoint for the Story Arcs tab. Saves ONLY the reading
 * orders auto-sync interval and ingestion mode, so it never resets unrelated
 * settings (scan interval, ComicVine key, formats) the way a partial body
 * sent to POST /api/v1/settings would. Re-arms the auto-sync scheduler.
 */
const { rearmStoryArcsSync: defaultRearm } = require('../../services/story-arcs-sync-scheduler');

const ALLOWED_MODES = ['both', 'issues', 'collected'];

function sanitizeIntervalDays(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.min(90, Math.round(num))) : 7;
}

module.exports = function attachAdminStoryArcsSettingsRoutes(router, deps) {
  const { saveSetting, requireAdmin, formatErrorMessage } = deps;
  const rearm = typeof deps.rearmStoryArcsSync === 'function' ? deps.rearmStoryArcsSync : defaultRearm;

  router.post('/api/v1/settings/story-arcs', requireAdmin, async (req, res) => {
    try {
      const { readingOrdersIntervalDays, readingOrdersMode } = req.body || {};
      const result = { ok: true };

      if (readingOrdersIntervalDays !== undefined) {
        const days = sanitizeIntervalDays(readingOrdersIntervalDays);
        if (typeof deps.setReadingOrdersIntervalDays === 'function') {
          deps.setReadingOrdersIntervalDays(days);
        }
        await saveSetting('readingOrdersIntervalDays', days);
        result.readingOrdersIntervalDays = days;
      }

      if (readingOrdersMode !== undefined) {
        const mode = ALLOWED_MODES.includes(readingOrdersMode) ? readingOrdersMode : 'both';
        if (typeof deps.setReadingOrdersMode === 'function') {
          deps.setReadingOrdersMode(mode);
        }
        await saveSetting('readingOrdersMode', mode);
        result.readingOrdersMode = mode;
      }

      Promise.resolve(rearm()).catch(() => {});
      res.json(result);
    } catch (e) {
      const message = typeof formatErrorMessage === 'function'
        ? formatErrorMessage(e, req, 'Failed to save story arcs settings')
        : 'Failed to save story arcs settings';
      res.status(400).json({ ok: false, message });
    }
  });
};
