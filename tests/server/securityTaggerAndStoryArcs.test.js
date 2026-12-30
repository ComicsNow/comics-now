'use strict';

const http = require('http');
const express = require('express');

async function startTestServer(app) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => {
          if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
          server.close(r);
        })
      });
    });
  });
}

describe('Item 5 & 6 (Node): Tagger token propagation and Story Arcs access control', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('tagger-process auto-generates TAGGER_INTERNAL_TOKEN and exposes auth headers', () => {
    const taggerProcess = require('../../server/services/tagger-process');
    expect(typeof taggerProcess.getTaggerInternalToken).toBe('function');
    expect(typeof taggerProcess.getTaggerAuthHeaders).toBe('function');
    const token = taggerProcess.getTaggerInternalToken();
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(taggerProcess.getTaggerAuthHeaders()).toEqual({ 'X-Tagger-Token': token });
  });

  test('GET /api/v1/story-arcs and /api/v1/story-arcs/:arcId enforce checkComicAccess and forward X-Tagger-Token + userId', async () => {
    const attachStoryArcs = require('../../server/routes/user/story-arcs');
    const taggerProcess = require('../../server/services/tagger-process');
    const expectedToken = taggerProcess.getTaggerInternalToken();

    const receivedHeaders = [];
    const receivedUrls = [];

    const mockTaggerApp = express();
    mockTaggerApp.get('/api/story-arcs', (req, res) => {
      receivedHeaders.push(req.headers['x-tagger-token']);
      receivedUrls.push(req.url);
      res.json([
        {
          id: 'arc-1',
          arcId: 'arc-1',
          edition: 'issue',
          title: 'Crisis',
          totalIssues: 2,
          ownedCount: 2,
          missingCount: 0,
          readCount: 2,
          completenessPercent: 100,
          readPercent: 100,
          readStatusCounts: { read: 2, reading: 0, unread: 0, missing: 0 },
          _ownedItems: [
            { comicId: 'c-allowed', readStatus: 'read' },
            { comicId: 'c-secret', readStatus: 'read' }
          ]
        }
      ]);
    });
    mockTaggerApp.get('/api/story-arcs/:arcId', (req, res) => {
      receivedHeaders.push(req.headers['x-tagger-token']);
      receivedUrls.push(req.url);
      res.json({
        id: 'arc-1',
        title: 'Crisis',
        totalIssues: 2,
        ownedCount: 2,
        readCount: 2,
        completenessPercent: 100,
        totalCollections: 1,
        ownedCollectionsCount: 1,
        readCollectionsCount: 1,
        collectionsCompletenessPercent: 100,
        issues: [
          { id: 1, position: 1, seriesName: 'Nightward', issueNumber: '1', owned: true, comicId: 'c-allowed', readStatus: 'read', lastReadPage: 19, pageCount: 20 },
          { id: 2, position: 2, seriesName: 'Secret', issueNumber: '1', owned: true, comicId: 'c-secret', readStatus: 'read', lastReadPage: 19, pageCount: 20 }
        ],
        collections: [
          { id: 10, position: 1, title: 'Secret TPB', owned: true, comicId: 'c-secret', readStatus: 'read', lastReadPage: 99 }
        ]
      });
    });

    const mockTagger = await startTestServer(mockTaggerApp);

    const comicsById = {
      'c-allowed': { id: 'c-allowed', path: '/mock/DC/Nightward/1.cbz', publisher: 'DC', series: 'Nightward' },
      'c-secret': { id: 'c-secret', path: '/mock/Secret/Secret/1.cbz', publisher: 'Secret', series: 'Secret' }
    };

    const app = express();
    app.use((req, res, next) => {
      req.user = { userId: 'u-restricted', role: 'user' };
      next();
    });
    const router = express.Router();
    attachStoryArcs(router, {
      getTaggerServiceUrl: () => mockTagger.baseUrl,
      isAuthEnabled: () => true,
      getComicsDirectories: () => ['/mock'],
      dbGet: async (sql, params) => comicsById[params[0]] || null,
      checkComicAccess: async ({ comicId }) => comicId === 'c-allowed'
    });
    app.use(router);
    const srv = await startTestServer(app);

    try {
      // 1. List endpoint filters restricted owned items and strips _ownedItems
      const listRes = await originalFetch(`${srv.baseUrl}/api/v1/story-arcs`);
      expect(listRes.status).toBe(200);
      const listData = await listRes.json();
      expect(listData.storyArcs).toHaveLength(1);
      expect(listData.storyArcs[0].ownedCount).toBe(1);
      expect(listData.storyArcs[0].missingCount).toBe(1);
      expect(listData.storyArcs[0].readCount).toBe(1);
      expect(listData.storyArcs[0].completenessPercent).toBe(50);
      expect(listData.storyArcs[0]._ownedItems).toBeUndefined();

      // 2. Detail endpoint redacts restricted issue & collection
      const detailRes = await originalFetch(`${srv.baseUrl}/api/v1/story-arcs/arc-1`);
      expect(detailRes.status).toBe(200);
      const detailData = await detailRes.json();
      const arc = detailData.storyArc;
      expect(arc.ownedCount).toBe(1);
      expect(arc.readCount).toBe(1);
      expect(arc.completenessPercent).toBe(50);
      expect(arc.issues[0]).toMatchObject({ owned: true, comicId: 'c-allowed' });
      expect(arc.issues[1]).toMatchObject({ owned: false, comicId: null, readStatus: 'missing', lastReadPage: 0 });
      expect(arc.ownedCollectionsCount).toBe(0);
      expect(arc.readCollectionsCount).toBe(0);
      expect(arc.collections[0]).toMatchObject({ owned: false, comicId: null, readStatus: 'missing', lastReadPage: 0 });

      // 3. Token & userId were forwarded to tagger
      expect(receivedHeaders).toEqual([expectedToken, expectedToken]);
      expect(receivedUrls[0]).toContain('userId=u-restricted');
      expect(receivedUrls[1]).toContain('userId=u-restricted');
    } finally {
      await srv.close();
      await mockTagger.close();
    }
  });
});
