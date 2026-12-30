'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('node:crypto');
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

describe('Item 12: Low-severity hardening and bug fixes', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.ALLOW_DEV_AUTH_BYPASS;
  });

  test('auth.js does not overwrite DB role on conflict, checks x-real-ip, and does not bypass JWT in NODE_ENV=development by default', async () => {
    const authSrc = fs.readFileSync(path.resolve(__dirname, '../../server/middleware/auth.js'), 'utf8');
    expect(authSrc).not.toMatch(/role\s*=\s*excluded\.role/);
    expect(authSrc).toContain("req.headers['x-real-ip']");

    jest.resetModules();
    const config = require('../../server/config');
    jest.spyOn(config, 'isAuthEnabled').mockReturnValue(true);
    jest.spyOn(config, 'getTrustedIPs').mockReturnValue(['127.0.0.1']);

    const { extractUserFromJWT } = require('../../server/middleware/auth');
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      // 1. x-real-ip defeats trusted IP bypass
      const res1 = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json: jest.fn() };
      const next1 = jest.fn();
      await extractUserFromJWT({
        path: '/api/v1/comics',
        headers: { 'x-real-ip': '203.0.113.5' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' }
      }, res1, next1);
      expect(next1).not.toHaveBeenCalled();
      expect(res1.statusCode).toBe(401);

      // 2. NODE_ENV=development does NOT bypass JWT when auth is enabled
      const res2 = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json: jest.fn() };
      const next2 = jest.fn();
      await extractUserFromJWT({
        path: '/api/v1/comics',
        headers: {},
        ip: '198.51.100.10',
        socket: { remoteAddress: '198.51.100.10' }
      }, res2, next2);
      expect(next2).not.toHaveBeenCalled();
      expect(res2.statusCode).toBe(401);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  test('crypto-vault.js encrypt() fails closed (throws) instead of returning plaintext on error', () => {
    const vault = require('../../server/utils/crypto-vault');
    jest.spyOn(crypto, 'createCipheriv').mockImplementation(() => {
      throw new Error('simulated cipher failure');
    });
    expect(() => vault.encrypt('mock-secret-value-001')).toThrow(/simulated cipher failure/);
  });

  test('admin/settings.js accepts masked API key placeholder without rejecting with 400', async () => {
    const attachSettings = require('../../server/routes/admin/settings');
    const validation = require('../../server/validation');
    const setComicVineApiKey = jest.fn();
    const saveSetting = jest.fn(async () => {});

    const app = express();
    app.use(express.json());
    const router = express.Router();
    attachSettings(router, {
      requireAdmin: (req, res, next) => next(),
      validateScanInterval: validation.validateScanInterval,
      validateApiKey: validation.validateApiKey,
      validatePageCacheMaxMb: validation.validatePageCacheMaxMb,
      setScanIntervalMinutes: jest.fn(),
      setAllowedFormats: jest.fn((v) => v),
      setMetadataStorage: jest.fn(),
      setComicVineApiKey,
      saveSetting,
      scheduleNextScan: jest.fn(),
      formatErrorMessage: (e) => e.message,
      getScanIntervalMinutes: () => 5,
      getAllowedFormats: () => 'cbz',
      getMetadataStorage: () => 'sidecar',
      getComicVineApiKey: () => ''
    });
    app.use(router);

    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interval: 10, apiKey: '••••••••••••1234' })
      });
      expect(res.status).toBe(200);
      expect(setComicVineApiKey).not.toHaveBeenCalled();
    } finally {
      await srv.close();
    }
  });

  test('admin/gemini.js ignores req.query.apiKey and only reads X-Gemini-Api-Key header', () => {
    const geminiSrc = fs.readFileSync(path.resolve(__dirname, '../../server/routes/admin/gemini.js'), 'utf8');
    expect(geminiSrc).not.toContain('req.query?.apiKey');
    expect(geminiSrc).not.toContain('req.query.apiKey');
  });

  test('metadata/issues.js returns 404 when ComicVine volume results is null', async () => {
    const { attachIssuesRoutes } = require('../../server/routes/user/metadata/issues');
    const app = express();
    const router = express.Router();
    attachIssuesRoutes(router, {
      getComicVineApiKey: () => 'mock-api-key-test-001',
      cvFetchJson: jest.fn(async () => ({ results: null })),
      COMICVINE_API_URL: 'https://comicvine.gamespot.com/api',
      formatErrorMessage: (e) => e.message,
      stripHtml: (s) => s,
      requireAdmin: (req, res, next) => next()
    });
    app.use(router);

    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/comicvine/volume/999999`);
      expect(res.status).toBe(404);
    } finally {
      await srv.close();
    }
  });

  test('admin/user-stats.js clamps negative days param to >= 1', async () => {
    const attachUserStats = require('../../server/routes/admin/user-stats');
    const app = express();
    const router = express.Router();
    attachUserStats(router, {
      dbGet: jest.fn(async () => ({ userId: 'u1', email: 'u1@test.local', role: 'user' })),
      dbAll: jest.fn(async () => []),
      log: jest.fn(),
      formatErrorMessage: (e) => e.message
    });
    app.use(router);

    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/users/u1/stats?days=-10`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.rangeDays).toBeGreaterThanOrEqual(1);
      expect(data.perDay.length).toBeGreaterThanOrEqual(1);
    } finally {
      await srv.close();
    }
  });

  test('tree-logs.js and catalog.js enforce path separator boundary when matching root folders', async () => {
    const attachTreeLogs = require('../../server/routes/admin/library/tree-logs');
    const app = express();
    const router = express.Router();
    attachTreeLogs(router, {
      log: jest.fn(),
      dbAll: jest.fn(async () => [
        { id: 'c1', path: '/comics/DC/Nightward/1.cbz', name: '1.cbz', publisher: 'DC', series: 'Nightward' },
        { id: 'c2', path: '/comics-other/Secret/1.cbz', name: '1.cbz', publisher: 'Secret', series: 'Secret' }
      ]),
      getComicsDirectories: () => ['/comics'],
      getConfig: () => ({ libraries: [{ path: '/comics', hierarchyMode: 'metadata' }] }),
      getLogs: () => [],
      formatErrorMessage: (e) => e.message,
      requireAdmin: (req, res, next) => next()
    });
    app.use(router);

    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/library-tree`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(Object.keys(data.tree['/comics'].children)).toEqual(['DC']);
    } finally {
      await srv.close();
    }
  });

  test('pdf-reader.js passes -- before filePath in pdfinfo and pdftoppm invocations', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../server/services/document-pages/pdf-reader.js'), 'utf8');
    expect(src).toMatch(/runCommand\(\s*'pdfinfo'\s*,\s*\[\s*'--'\s*,\s*filePath\s*\]\s*\)/);
    expect(src).toMatch(/'-singlefile'\s*,\s*'--'\s*,\s*filePath/);
  });
});
