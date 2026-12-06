/**
 * User Story Arcs & Continuity Route Handler (Reverse Proxy to Python Service)
 *
 * Proxies all story arc crawler, sync, matching, and batch tagging operations
 * to the Python Tag Comics Now service (http://127.0.0.1:5000/api/story-arcs/*).
 */
const http = require('http');
const https = require('https');
const { getTaggerAuthHeaders } = require('../../services/tagger-process');

const SAFE_PARAM_RE = /^[a-zA-Z0-9_-]+$/;

function getTaggerBaseUrl(deps) {
  return (deps && typeof deps.getTaggerServiceUrl === 'function' && deps.getTaggerServiceUrl()) ||
         (deps && deps.config && deps.config.taggerServiceUrl) ||
         process.env.TAGGER_SERVICE_URL ||
         'http://127.0.0.1:5000';
}

function proxySseStream(req, res, targetUrl, logLabel) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(': keepalive\n\n');

  const endClient = () => {
    try {
      if (!res.writableEnded) res.end();
    } catch (_) {}
  };

  try {
    const parsedUrl = new URL(targetUrl);
    const transport = parsedUrl.protocol === 'https:' ? https : http;
    const upstreamReq = transport.get(parsedUrl, { headers: getTaggerAuthHeaders() }, (upstreamRes) => {
      upstreamRes.on('data', (chunk) => {
        try { if (!res.writableEnded) res.write(chunk); } catch (_) {}
      });
      upstreamRes.on('end', endClient);
      upstreamRes.on('error', (err) => {
        console.warn(`[StoryArcsProxy] ${logLabel} response error:`, err.message);
        endClient();
      });
    });
    upstreamReq.on('error', (err) => {
      console.warn(`[StoryArcsProxy] ${logLabel} error:`, err.message);
      endClient();
    });
    req.on('close', () => {
      upstreamReq.destroy();
    });
  } catch (e) {
    console.warn(`[StoryArcsProxy] Failed to connect to ${logLabel}:`, e.message);
    endClient();
  }
}

function attachUserStoryArcsRoutes(router, deps) {
  if (!router || typeof router.get !== 'function') return;
  const adminGuard = deps?.requireAdminAuth || deps?.requireAdmin;
  const syncMiddlewares = typeof adminGuard === 'function' ? [adminGuard] : [];

  const needsAccessFilter = (req) => (
    typeof deps?.isAuthEnabled === 'function' &&
    deps.isAuthEnabled() &&
    req.user?.role !== 'admin'
  );

  // Helper to verify non-admin access to a comic when auth is enabled
  async function checkComicIdAccess(req, targetComicId, accessCache) {
    if (typeof deps?.isAuthEnabled !== 'function' || !deps.isAuthEnabled()) return true;
    if (!req.user) return false;
    if (req.user.role === 'admin') return true;
    if (typeof deps.dbGet !== 'function' || typeof deps.checkComicAccess !== 'function') return true;
    if (accessCache && accessCache.has(targetComicId)) return accessCache.get(targetComicId);
    const comic = await deps.dbGet('SELECT id, path, publisher, series FROM comics WHERE id = ?', [targetComicId]);
    let allowed = false;
    if (comic) {
      const rootFolders = typeof deps.getComicsDirectories === 'function' ? deps.getComicsDirectories() : [];
      allowed = Boolean(await deps.checkComicAccess({
        userId: req.user.userId,
        userRole: req.user.role,
        comicPath: comic.path,
        publisher: comic.publisher,
        series: comic.series,
        rootFolders,
        comicId: comic.id
      }));
    }
    if (accessCache) accessCache.set(targetComicId, allowed);
    return allowed;
  }

  // Helper for JSON proxy requests
  async function proxyJson(req, res, targetPath, method = 'GET', body = null) {
    try {
      const baseUrl = getTaggerBaseUrl(deps);
      const url = new URL(targetPath, baseUrl);
      if (req.query) {
        for (const [k, v] of Object.entries(req.query)) {
          if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
        }
      }
      const opts = {
        method,
        headers: getTaggerAuthHeaders({ 'Content-Type': 'application/json' }),
        signal: AbortSignal.timeout(10000)
      };
      if (body) {
        opts.body = JSON.stringify(body);
      }
      const upstream = await fetch(url.toString(), opts);
      const data = await upstream.json();
      return res.status(upstream.status).json(data);
    } catch (err) {
      console.warn(`[StoryArcsProxy] Error proxying ${method} ${targetPath}:`, err.message);
      if (method === 'GET' && targetPath === '/api/story-arcs') {
        return res.json({ ok: true, storyArcs: [] });
      }
      return res.status(502).json({ ok: false, error: 'Tag Comics Now service unavailable' });
    }
  }

  // GET /api/v1/story-arcs
  router.get('/api/v1/story-arcs', async (req, res) => {
    try {
      const baseUrl = getTaggerBaseUrl(deps);
      const url = new URL('/api/story-arcs', baseUrl);
      if (req.query.publisher) url.searchParams.set('publisher', req.query.publisher);
      if (req.query.search) url.searchParams.set('search', req.query.search);
      if (req.query.edition) url.searchParams.set('edition', req.query.edition);
      if (req.user?.userId) url.searchParams.set('userId', req.user.userId);
      const restrictUser = needsAccessFilter(req);
      if (restrictUser) url.searchParams.set('includeOwnedIds', '1');

      const upstream = await fetch(url.toString(), {
        headers: getTaggerAuthHeaders(),
        signal: AbortSignal.timeout(5000)
      });
      const data = await upstream.json();
      const rawArcs = Array.isArray(data) ? data : (data.storyArcs || []);

      if (!restrictUser) {
        const storyArcs = rawArcs.map((arc) => {
          if (!arc || typeof arc !== 'object') return arc;
          const copy = { ...arc };
          delete copy._ownedItems;
          return copy;
        });
        return res.json({ ok: true, storyArcs });
      }

      const accessCache = new Map();
      const storyArcs = [];
      for (const arc of rawArcs) {
        if (!arc || typeof arc !== 'object') continue;
        const copy = { ...arc };
        const ownedItems = Array.isArray(copy._ownedItems) ? copy._ownedItems : null;
        delete copy._ownedItems;

        const total = copy.edition === 'collection'
          ? (Number(copy.totalCollections) || 0)
          : (Number(copy.totalIssues) || 0);

        if (ownedItems) {
          let ownedCount = 0;
          let readCount = 0;
          let readingCount = 0;
          let unreadCount = 0;
          for (const item of ownedItems) {
            if (item?.comicId && (await checkComicIdAccess(req, item.comicId, accessCache))) {
              ownedCount += 1;
              if (item.readStatus === 'read') readCount += 1;
              else if (item.readStatus === 'reading') readingCount += 1;
              else unreadCount += 1;
            }
          }
          const missingCount = Math.max(0, total - ownedCount);
          copy.ownedCount = ownedCount;
          copy.missingCount = missingCount;
          copy.readCount = readCount;
          copy.completenessPercent = total > 0 ? Math.round((ownedCount / total) * 1000) / 10 : 0;
          copy.readPercent = total > 0 ? Math.round((readCount / total) * 1000) / 10 : 0;
          copy.readStatusCounts = { read: readCount, reading: readingCount, unread: unreadCount, missing: missingCount };
        } else {
          // Fail closed when upstream does not provide owned IDs for access verification
          copy.ownedCount = 0;
          copy.missingCount = total;
          copy.readCount = 0;
          copy.completenessPercent = 0;
          copy.readPercent = 0;
          copy.readStatusCounts = { read: 0, reading: 0, unread: 0, missing: total };
        }
        storyArcs.push(copy);
      }

      return res.json({ ok: true, storyArcs });
    } catch (err) {
      console.warn('[StoryArcsProxy] Fallback story arcs lookup:', err.message);
      return res.json({ ok: true, storyArcs: [] });
    }
  });

  // GET /api/v1/comics/:comicId/continuity
  router.get('/api/v1/comics/:comicId/continuity', async (req, res) => {
    const comicId = req.params.comicId;
    if (!comicId || !SAFE_PARAM_RE.test(comicId)) {
      return res.status(400).json({ ok: false, error: 'Invalid comic ID' });
    }
    if (typeof deps?.isAuthEnabled === 'function' && deps.isAuthEnabled()) {
      if (!req.user) {
        return res.status(401).json({ ok: false, error: 'Unauthorized' });
      }
      if (!(await checkComicIdAccess(req, comicId))) {
        return res.status(403).json({ ok: false, error: 'Forbidden' });
      }
    }
    try {
      const baseUrl = getTaggerBaseUrl(deps);
      const url = new URL(`/api/story-arcs/continuity/next/${encodeURIComponent(comicId)}`, baseUrl);
      if (req.user?.userId) url.searchParams.set('userId', req.user.userId);
      const upstream = await fetch(url.toString(), {
        headers: getTaggerAuthHeaders(),
        signal: AbortSignal.timeout(5000)
      });
      const data = await upstream.json();
      if (data && needsAccessFilter(req)) {
        const accessCache = new Map();
        if (Array.isArray(data.earlierUnread)) {
          const filtered = [];
          for (const item of data.earlierUnread) {
            const id = item && (item.id || item.comicId);
            if (id && (await checkComicIdAccess(req, id, accessCache))) {
              filtered.push(item);
            }
          }
          data.earlierUnread = filtered;
        }
        if (data.nextIssue && typeof data.nextIssue === 'object') {
          const nextId = data.nextIssue.id || data.nextIssue.comicId;
          if (!nextId || !(await checkComicIdAccess(req, nextId, accessCache))) {
            data.nextIssue = null;
          }
        }
      }
      return res.json({ ok: true, ...data });
    } catch (err) {
      return res.json({ ok: true, hasArc: false, earlierUnread: [] });
    }
  });

  // GET /api/v1/story-arcs/sync/status
  router.get('/api/v1/story-arcs/sync/status', (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/sync/status', 'GET');
  });

  // GET /api/v1/story-arcs/logs
  router.get('/api/v1/story-arcs/logs', ...syncMiddlewares, (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/logs', 'GET');
  });

  // DELETE /api/v1/story-arcs/logs
  router.delete('/api/v1/story-arcs/logs', ...syncMiddlewares, (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/logs', 'DELETE');
  });

  // GET /api/v1/story-arcs/batch-tag/publishers
  router.get('/api/v1/story-arcs/batch-tag/publishers', ...syncMiddlewares, (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/batch-tag/publishers', 'GET');
  });

  // POST /api/v1/story-arcs/sync
  router.post('/api/v1/story-arcs/sync', ...syncMiddlewares, async (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/sync', 'POST', req.body || {});
  });

  // POST /api/v1/story-arcs/sync/cancel
  router.post('/api/v1/story-arcs/sync/cancel', ...syncMiddlewares, (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/sync/cancel', 'POST');
  });

  // GET /api/v1/story-arcs/batch-tag/status
  router.get('/api/v1/story-arcs/batch-tag/status', ...syncMiddlewares, (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/batch-tag/status', 'GET');
  });

  // POST /api/v1/story-arcs/batch-tag
  router.post('/api/v1/story-arcs/batch-tag', ...syncMiddlewares, async (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/batch-tag', 'POST', req.body || {});
  });

  // POST /api/v1/story-arcs/batch-tag/cancel
  router.post('/api/v1/story-arcs/batch-tag/cancel', ...syncMiddlewares, (req, res) => {
    return proxyJson(req, res, '/api/story-arcs/batch-tag/cancel', 'POST');
  });

  // GET /api/v1/story-arcs/stream (SSE Proxy)
  router.get('/api/v1/story-arcs/stream', ...syncMiddlewares, (req, res) => {
    const baseUrl = getTaggerBaseUrl(deps);
    proxySseStream(req, res, `${baseUrl}/api/story-arcs/stream`, 'SSE stream');
  });

  // GET /api/v1/story-arcs/batch-tag/stream (SSE Proxy)
  router.get('/api/v1/story-arcs/batch-tag/stream', ...syncMiddlewares, (req, res) => {
    const baseUrl = getTaggerBaseUrl(deps);
    proxySseStream(req, res, `${baseUrl}/api/story-arcs/batch-tag/stream`, 'Batch tag stream');
  });

  // GET /api/v1/story-arcs/:arcId
  router.get('/api/v1/story-arcs/:arcId', async (req, res) => {
    const arcId = req.params.arcId;
    if (!arcId || !SAFE_PARAM_RE.test(arcId)) {
      return res.status(400).json({ ok: false, error: 'Invalid story arc ID' });
    }
    try {
      const baseUrl = getTaggerBaseUrl(deps);
      const url = new URL(`/api/story-arcs/${encodeURIComponent(arcId)}`, baseUrl);
      if (req.user?.userId) url.searchParams.set('userId', req.user.userId);
      const upstream = await fetch(url.toString(), {
        headers: getTaggerAuthHeaders(),
        signal: AbortSignal.timeout(5000)
      });
      const data = await upstream.json();
      if (upstream.status === 404) {
        return res.status(404).json({ ok: false, error: 'Story arc not found' });
      }
      if (data && typeof data === 'object' && needsAccessFilter(req)) {
        const accessCache = new Map();
        if (Array.isArray(data.issues)) {
          let ownedCount = 0;
          let readCount = 0;
          for (let i = 0; i < data.issues.length; i++) {
            const iss = data.issues[i];
            if (iss && iss.owned) {
              const allowed = iss.comicId && (await checkComicIdAccess(req, iss.comicId, accessCache));
              if (!allowed) {
                data.issues[i] = { ...iss, owned: false, comicId: null, readStatus: 'missing', lastReadPage: 0, pageCount: 0 };
              } else {
                ownedCount += 1;
                if (iss.readStatus === 'read') readCount += 1;
              }
            }
          }
          data.ownedCount = ownedCount;
          data.readCount = readCount;
          data.completenessPercent = data.issues.length > 0 ? Math.round((ownedCount / data.issues.length) * 1000) / 10 : 0;
        }
        if (Array.isArray(data.collections)) {
          let ownedCol = 0;
          let readCol = 0;
          for (let i = 0; i < data.collections.length; i++) {
            const col = data.collections[i];
            if (col && col.owned) {
              const allowed = col.comicId && (await checkComicIdAccess(req, col.comicId, accessCache));
              if (!allowed) {
                data.collections[i] = { ...col, owned: false, comicId: null, readStatus: 'missing', lastReadPage: 0 };
              } else {
                ownedCol += 1;
                if (col.readStatus === 'read') readCol += 1;
              }
            }
          }
          data.ownedCollectionsCount = ownedCol;
          data.readCollectionsCount = readCol;
          data.collectionsCompletenessPercent = data.collections.length > 0 ? Math.round((ownedCol / data.collections.length) * 1000) / 10 : 0;
        }
      }
      return res.json({ ok: true, storyArc: data });
    } catch (err) {
      console.warn('[StoryArcsProxy] Error fetching story arc detail:', err.message);
      return res.status(502).json({ ok: false, error: 'Tag Comics Now service unavailable' });
    }
  });
}

module.exports = attachUserStoryArcsRoutes;
