/**
 * Story Arcs (ReadingOrders.com) Auto-Sync Scheduler
 *
 * Periodically checks whether the reading orders crawl is due, based on the
 * admin "Auto-Sync Schedule (Days)" setting (`readingOrdersIntervalDays`,
 * 0 = disabled) and the crawler's persisted `lastSyncTime` reported by the
 * Python Tag Comics Now service. When due, it POSTs a non-forced delta sync.
 *
 * Design notes:
 * - Checks run hourly (not one giant setTimeout) and re-read settings each
 *   time, so changing the interval takes effect without a restart.
 * - Using the persisted lastSyncTime means service restarts never trigger an
 *   immediate re-crawl unless one is genuinely due.
 * - A crawl that errors does not update lastSyncTime, so an in-memory
 *   attempt backoff prevents hammering the remote site every hour.
 * - All timers are unref'd so they never keep the process alive.
 */

const { getTaggerAuthHeaders } = require('./tagger-process');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DEFAULT_CHECK_INTERVAL_MS = HOUR_MS;
const DEFAULT_INITIAL_DELAY_MS = 5 * 60 * 1000;
const MAX_ATTEMPT_BACKOFF_MS = 6 * HOUR_MS;
const REQUEST_TIMEOUT_MS = 10000;

/**
 * Parses the crawler's lastSyncTime (Unix seconds or ms, number or numeric
 * string) into epoch milliseconds, or null when unknown.
 */
function parseLastSyncMs(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric < 1e12 ? numeric * 1000 : numeric;
}

function createStoryArcsSyncScheduler(options) {
  const {
    getIntervalDays,
    getMode,
    getTaggerBaseUrl,
    fetchImpl = (...args) => fetch(...args),
    log = () => {},
    now = () => Date.now(),
    checkIntervalMs = DEFAULT_CHECK_INTERVAL_MS,
    initialDelayMs = DEFAULT_INITIAL_DELAY_MS
  } = options;

  let initialTimer = null;
  let intervalTimer = null;
  let inFlight = null;
  let lastAttemptMs = null;

  function buildUrl(pathname) {
    return new URL(pathname, getTaggerBaseUrl()).toString();
  }

  async function fetchStatus() {
    const res = await fetchImpl(buildUrl('/api/story-arcs/sync/status'), {
      method: 'GET',
      headers: getTaggerAuthHeaders(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) throw new Error(`status endpoint returned ${res.status}`);
    return res.json();
  }

  async function requestSync(mode) {
    return fetchImpl(buildUrl('/api/story-arcs/sync'), {
      method: 'POST',
      headers: getTaggerAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ mode, force: false }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  }

  async function runCheck() {
    const days = Number(getIntervalDays()) || 0;
    if (days <= 0) return { triggered: false, reason: 'disabled' };

    const intervalMs = days * DAY_MS;
    const currentMs = now();
    if (lastAttemptMs !== null && currentMs - lastAttemptMs < Math.min(intervalMs, MAX_ATTEMPT_BACKOFF_MS)) {
      return { triggered: false, reason: 'recently-attempted' };
    }

    let status;
    try {
      status = await fetchStatus();
    } catch (err) {
      log('WARN', 'STORY_ARCS', `Auto-sync check skipped: tagger unavailable (${err.message})`);
      return { triggered: false, reason: 'tagger-unavailable' };
    }

    if (status && status.isSyncing) return { triggered: false, reason: 'already-running' };

    const lastSyncMs = parseLastSyncMs(status && status.lastSyncTime);
    if (lastSyncMs !== null && currentMs - lastSyncMs < intervalMs) {
      return { triggered: false, reason: 'not-due' };
    }

    const mode = getMode();
    let res;
    try {
      res = await requestSync(mode);
    } catch (err) {
      log('WARN', 'STORY_ARCS', `Auto-sync trigger failed: ${err.message}`);
      return { triggered: false, reason: 'tagger-unavailable' };
    }
    if (res.status === 409) return { triggered: false, reason: 'already-running' };
    if (!res.ok) {
      log('WARN', 'STORY_ARCS', `Auto-sync trigger rejected with HTTP ${res.status}`);
      return { triggered: false, reason: 'rejected' };
    }

    lastAttemptMs = currentMs;
    log('INFO', 'STORY_ARCS', `Auto-sync started (every ${days} day(s), mode: ${mode})`);
    return { triggered: true, reason: 'due' };
  }

  /** Runs a single due-check; concurrent callers share the in-flight check. */
  function checkNow() {
    if (!inFlight) {
      inFlight = runCheck()
        .catch((err) => {
          log('WARN', 'STORY_ARCS', `Auto-sync check error: ${err.message}`);
          return { triggered: false, reason: 'error' };
        })
        .finally(() => { inFlight = null; });
    }
    return inFlight;
  }

  function stop() {
    if (initialTimer) clearTimeout(initialTimer);
    if (intervalTimer) clearInterval(intervalTimer);
    initialTimer = null;
    intervalTimer = null;
  }

  function start() {
    stop();
    initialTimer = setTimeout(() => { checkNow(); }, initialDelayMs);
    intervalTimer = setInterval(() => { checkNow(); }, checkIntervalMs);
    if (initialTimer.unref) initialTimer.unref();
    if (intervalTimer.unref) intervalTimer.unref();
    return { initialTimer, intervalTimer };
  }

  /** Called after the interval/mode settings change: re-check immediately. */
  function rearm() {
    lastAttemptMs = null;
    return checkNow();
  }

  return { start, stop, checkNow, rearm };
}

// --- Process-wide singleton used by server.js and the settings route ---
let activeScheduler = null;

function scheduleStoryArcsSync(options) {
  if (activeScheduler) activeScheduler.stop();
  activeScheduler = createStoryArcsSyncScheduler(options);
  activeScheduler.start();
  return activeScheduler;
}

function rearmStoryArcsSync() {
  if (!activeScheduler) return Promise.resolve({ triggered: false, reason: 'not-started' });
  return activeScheduler.rearm();
}

module.exports = {
  createStoryArcsSyncScheduler,
  scheduleStoryArcsSync,
  rearmStoryArcsSync,
  parseLastSyncMs,
  DEFAULT_CHECK_INTERVAL_MS
};
