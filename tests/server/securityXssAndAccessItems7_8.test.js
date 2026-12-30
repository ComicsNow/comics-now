'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const os = require('os');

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

describe('Item 7: XSS sinks in public/index.html and tagger/templates/index.html', () => {
  test('public/index.html showUserBadge uses DOM APIs instead of innerHTML interpolation', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf8');
    expect(html).not.toContain('${window.syncManager.userEmail}');
  });

  test('tagger/templates/index.html defines escapeHtml + safeHttpUrl and removes raw innerHTML sinks', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../../tagger/templates/index.html'), 'utf8');
    expect(html).toMatch(/function\s+escapeHtml\s*\(/);
    expect(html).toMatch(/function\s+safeHttpUrl\s*\(/);
    // Spot-check previously vulnerable sinks
    expect(html).not.toContain("dirEl.innerHTML = '📁 <span style=\"font-weight: 500; white-space: pre;\">' + dir.name");
    expect(html).not.toContain('Error: \' + data.error');
    expect(html).not.toContain('src="${cand.metadata.cover_image_url');
    expect(html).not.toContain('href="${res.source}"');
    expect(html).not.toContain('>${res.filename}</td>');
  });
});

describe('Item 8: Reading lists access control, folder viewer, and library-preferences redaction', () => {
  test('POST /api/v1/reading-lists/import enforces checkComicAccess for non-admins', async () => {
    const attachOrder = require('../../server/routes/user/reading-lists/order');
    const inserted = [];
    const comicsDb = {
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa': { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', path: '/mock/Allowed/1.cbz', publisher: 'DC', series: 'Nightward' },
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb': { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', path: '/mock/Secret/1.cbz', publisher: 'Secret', series: 'Secret' }
    };

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.user = { userId: 'u1', role: 'user' }; next(); });
    const router = express.Router();
    attachOrder(router, {
      requireAuth: (req, res, next) => next(),
      isAuthEnabled: () => true,
      dbAll: jest.fn(async () => []),
      dbGet: jest.fn(async (sql, params) => comicsDb[params[0]] || null),
      dbRun: jest.fn(async (sql, params) => {
        if (sql.includes('INSERT INTO reading_list_items')) inserted.push(params[1]);
        return { changes: 1 };
      }),
      createId: (s) => `id_${s.slice(0, 8)}`,
      formatErrorMessage: (e) => e.message,
      validateComicId: (id) => ({ valid: true, sanitized: id }),
      log: jest.fn(),
      getComicsDirectories: () => ['/mock'],
      checkComicAccess: jest.fn(async ({ comicId }) => comicId === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    });
    app.use(router);
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/reading-lists/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lists: [{
            name: 'Imported',
            comics: [
              { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', sortOrder: 0 },
              { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', sortOrder: 1 }
            ]
          }]
        })
      });
      expect(res.status).toBe(200);
      expect(inserted).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']);
    } finally {
      await srv.close();
    }
  });

  test('GET /api/v1/reading-lists filters restricted thumbnailPath and publishers via checkComicAccess', async () => {
    const attachCrud = require('../../server/routes/user/reading-lists/crud');
    const app = express();
    app.use((req, res, next) => { req.user = { userId: 'u1', role: 'user' }; next(); });
    const router = express.Router();
    attachCrud(router, {
      requireAuth: (req, res, next) => next(),
      isAuthEnabled: () => true,
      dbAll: jest.fn(async (sql) => {
        if (sql.includes('FROM reading_lists') && !sql.includes('FROM reading_list_items')) {
          return [{ id: 'list-1', userId: 'u1', name: 'Mixed', description: '', sortOrder: 0, created: 1, updated: 1 }];
        }
        if (sql.includes('FROM reading_list_items')) {
          return [
            { listId: 'list-1', comicId: 'c-secret', sortOrder: 0, path: '/mock/Secret/1.cbz', publisher: 'SecretPub', series: 'SecretSer', thumbnailPath: 'secret_thumb.jpg', lastReadPage: 0, totalPages: 20 },
            { listId: 'list-1', comicId: 'c-ok', sortOrder: 1, path: '/mock/DC/1.cbz', publisher: 'DC Comics', series: 'Nightward', thumbnailPath: 'ok_thumb.jpg', lastReadPage: 19, totalPages: 20 }
          ];
        }
        return [];
      }),
      dbGet: jest.fn(),
      dbRun: jest.fn(),
      createId: () => 'id1',
      formatErrorMessage: (e) => e.message,
      validateComicId: (id) => ({ valid: true, sanitized: id }),
      log: jest.fn(),
      getComicsDirectories: () => ['/mock'],
      checkComicAccess: jest.fn(async ({ comicId }) => comicId === 'c-ok')
    });
    app.use(router);
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/reading-lists`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.lists).toHaveLength(1);
      expect(data.lists[0].thumbnailPath).toBe('ok_thumb.jpg');
      expect(data.lists[0].publishers).toEqual(['DC Comics']);
      expect(data.lists[0].totalComics).toBe(1);
      expect(data.lists[0].readComics).toBe(1);
    } finally {
      await srv.close();
    }
  });

  test('folders.js honors folder-mode grants and does not crash when absoluteRootDir is missing', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-folders-test-'));
    const grantedSub = path.join(tmpRoot, 'SubA');
    const deniedSub = path.join(tmpRoot, 'SubB');
    fs.mkdirSync(grantedSub);
    fs.mkdirSync(deniedSub);

    const configMod = require('../../server/config');
    jest.spyOn(configMod, 'getLibraries').mockReturnValue([{ path: tmpRoot, hierarchyMode: 'folder' }]);
    jest.spyOn(configMod, 'getConfig').mockReturnValue({ comicsLocation: '' });

    const attachFolders = require('../../server/routes/user/library/folders');
    const app = express();
    app.use((req, res, next) => { req.user = { userId: 'u1', role: 'user' }; next(); });
    const router = express.Router();
    attachFolders(router, {
      log: jest.fn(),
      dbAll: jest.fn(async () => [
        { accessType: 'root_folder', accessValue: tmpRoot, direct_access: 1, child_access: 0 },
        { accessType: 'folder', accessValue: grantedSub, direct_access: 1, child_access: 1 }
      ]),
      formatErrorMessage: (e) => e.message,
      getComicsDirectories: () => [tmpRoot],
      getLibraryIdFromPath: () => 'lib_0',
      getAllowedFormats: () => 'cbz',
      resolvePath: (p) => (p === 'lib_0' ? tmpRoot : p),
      generateVirtualMetadata: () => ({ Publisher: 'P', Series: 'S' }),
      checkComicAccess: jest.fn(async () => true),
      getReadingPrefMaps: jest.fn(async () => ({})),
      resolveReadingModes: () => ({ mangaMode: false, continuousMode: false }),
      requireAuth: (req, res, next) => next()
    });
    app.use(router);
    const srv = await startTestServer(app);
    try {
      const encoded = Buffer.from(tmpRoot, 'utf8').toString('base64');
      const res = await fetch(`${srv.baseUrl}/api/v1/folders/${encoded}`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.folders.map((f) => f.name)).toEqual(['SubA']);
    } finally {
      await srv.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      jest.restoreAllMocks();
    }
  });

  test('GET /api/v1/user/library-preferences returns redacted lib_X identifiers instead of raw absolute paths', async () => {
    const attachReading = require('../../server/routes/user/reading');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.user = { userId: 'u1', role: 'user' }; next(); });
    const router = express.Router();
    attachReading(router, {
      dbGet: jest.fn(async () => ({ mangaMode: 1, continuousMode: 0 })),
      dbRun: jest.fn(async () => ({ changes: 1 })),
      log: jest.fn(),
      formatErrorMessage: (e) => e.message,
      validateComicId: (id) => ({ valid: true, sanitized: id }),
      requireAuth: (req, res, next) => next(),
      setReadingPreference: jest.fn(async () => {}),
      getComicsDirectories: () => ['/secret/server/comics'],
      getLibraryIdFromPath: (dir) => (dir === '/secret/server/comics' ? 'lib_0' : null),
      resolvePath: (p) => (p === 'lib_0' ? '/secret/server/comics' : p)
    });
    app.use(router);
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/user/library-preferences`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.preferences).toHaveLength(1);
      expect(data.preferences[0].path).toBe('lib_0');
      expect(JSON.stringify(data)).not.toContain('/secret/server/comics');

      // POST accepts lib_0 and resolves it to the configured root
      const postRes = await fetch(`${srv.baseUrl}/api/v1/user/library-preferences`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'lib_0', mangaMode: true, continuousMode: false })
      });
      expect(postRes.status).toBe(200);
    } finally {
      await srv.close();
    }
  });
});
