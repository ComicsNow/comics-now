const {
  createStoryArcsSyncScheduler,
  DEFAULT_CHECK_INTERVAL_MS
} = require('../../../server/services/story-arcs-sync-scheduler');

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = Date.UTC(2026, 10, 29, 12, 0, 0);

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function buildScheduler(overrides = {}) {
  const calls = [];
  const statusBody = overrides.statusBody || { isSyncing: false, lastSyncTime: null };
  const syncResponse = overrides.syncResponse || jsonResponse(200, { ok: true, started: true });
  const fetchImpl = overrides.fetchImpl || jest.fn(async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.endsWith('/api/story-arcs/sync/status')) return jsonResponse(200, statusBody);
    if (url.endsWith('/api/story-arcs/sync')) return syncResponse;
    throw new Error(`unexpected url ${url}`);
  });
  let nowMs = overrides.nowMs ?? NOW_MS;
  const scheduler = createStoryArcsSyncScheduler({
    getIntervalDays: overrides.getIntervalDays || (() => 7),
    getMode: overrides.getMode || (() => 'issues'),
    getTaggerBaseUrl: () => 'http://tagger.test:5000',
    fetchImpl,
    log: jest.fn(),
    now: () => nowMs
  });
  return { scheduler, calls, fetchImpl, setNow: (v) => { nowMs = v; } };
}

describe('story arcs auto-sync scheduler', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test('no-op when interval days is 0 (disabled)', async () => {
    const { scheduler, fetchImpl } = buildScheduler({ getIntervalDays: () => 0 });
    const result = await scheduler.checkNow();
    expect(result).toEqual({ triggered: false, reason: 'disabled' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('skips when last sync is more recent than the interval', async () => {
    const lastSyncTime = Math.floor((NOW_MS - 2 * DAY_MS) / 1000);
    const { scheduler, calls } = buildScheduler({ statusBody: { isSyncing: false, lastSyncTime } });
    const result = await scheduler.checkNow();
    expect(result).toEqual({ triggered: false, reason: 'not-due' });
    expect(calls.map(c => c.url)).toEqual(['http://tagger.test:5000/api/story-arcs/sync/status']);
  });

  test('triggers a non-forced sync with configured mode when due', async () => {
    const lastSyncTime = Math.floor((NOW_MS - 8 * DAY_MS) / 1000);
    const { scheduler, calls } = buildScheduler({ statusBody: { isSyncing: false, lastSyncTime } });
    const result = await scheduler.checkNow();
    expect(result).toEqual({ triggered: true, reason: 'due' });
    const post = calls.find(c => c.url === 'http://tagger.test:5000/api/story-arcs/sync');
    expect(post.opts.method).toBe('POST');
    expect(JSON.parse(post.opts.body)).toEqual({ mode: 'issues', force: false });
  });

  test('triggers when there has never been a sync', async () => {
    const { scheduler } = buildScheduler({ statusBody: { isSyncing: false, lastSyncTime: null } });
    expect(await scheduler.checkNow()).toEqual({ triggered: true, reason: 'due' });
  });

  test('accepts lastSyncTime as a numeric string', async () => {
    const lastSyncTime = String(Math.floor((NOW_MS - DAY_MS) / 1000));
    const { scheduler } = buildScheduler({ statusBody: { isSyncing: false, lastSyncTime } });
    expect(await scheduler.checkNow()).toEqual({ triggered: false, reason: 'not-due' });
  });

  test('skips when a sync is already running', async () => {
    const { scheduler, calls } = buildScheduler({ statusBody: { isSyncing: true, lastSyncTime: null } });
    expect(await scheduler.checkNow()).toEqual({ triggered: false, reason: 'already-running' });
    expect(calls).toHaveLength(1);
  });

  test('treats a 409 from the tagger as already running', async () => {
    const { scheduler } = buildScheduler({
      syncResponse: jsonResponse(409, { ok: false, error: 'busy' })
    });
    expect(await scheduler.checkNow()).toEqual({ triggered: false, reason: 'already-running' });
  });

  test('reports tagger unavailable without throwing', async () => {
    const fetchImpl = jest.fn(async () => { throw new Error('ECONNREFUSED'); });
    const { scheduler } = buildScheduler({ fetchImpl });
    expect(await scheduler.checkNow()).toEqual({ triggered: false, reason: 'tagger-unavailable' });
  });

  test('backs off after a trigger whose crawl failed to record a sync time', async () => {
    const { scheduler, calls, setNow } = buildScheduler();
    expect((await scheduler.checkNow()).triggered).toBe(true);
    setNow(NOW_MS + 60 * 60 * 1000);
    expect(await scheduler.checkNow()).toEqual({ triggered: false, reason: 'recently-attempted' });
    expect(calls.filter(c => c.url.endsWith('/sync'))).toHaveLength(1);
  });

  test('start() checks periodically with unref timers and stop() clears them', async () => {
    jest.useFakeTimers();
    const { scheduler, fetchImpl } = buildScheduler({ getIntervalDays: () => 0 });
    const getDays = jest.fn(() => 0);
    const s2 = createStoryArcsSyncScheduler({
      getIntervalDays: getDays,
      getMode: () => 'both',
      getTaggerBaseUrl: () => 'http://tagger.test:5000',
      fetchImpl,
      log: jest.fn(),
      now: () => NOW_MS,
      initialDelayMs: 1000,
      checkIntervalMs: 5000
    });
    const handle = s2.start();
    expect(handle.initialTimer.hasRef()).toBe(false);
    expect(handle.intervalTimer.hasRef()).toBe(false);
    await jest.advanceTimersByTimeAsync(1000);
    expect(getDays).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(10000);
    expect(getDays).toHaveBeenCalledTimes(3);
    s2.stop();
    await jest.advanceTimersByTimeAsync(20000);
    expect(getDays).toHaveBeenCalledTimes(3);
    expect(DEFAULT_CHECK_INTERVAL_MS).toBe(60 * 60 * 1000);
    scheduler.stop();
  });

  test('rearm() re-reads settings and checks immediately', async () => {
    let days = 0;
    const { scheduler, calls } = buildScheduler({ getIntervalDays: () => days });
    expect((await scheduler.rearm()).reason).toBe('disabled');
    days = 7;
    expect(await scheduler.rearm()).toEqual({ triggered: true, reason: 'due' });
    expect(calls.some(c => c.url.endsWith('/api/story-arcs/sync'))).toBe(true);
  });
});
