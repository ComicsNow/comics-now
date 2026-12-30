'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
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

describe('Item 9: Synchronous SQLite transactions (connection, progress, cleanup, admin/users)', () => {
  test('server/db/connection.js exports dbTransaction using better-sqlite3 db.transaction', () => {
    const conn = require('../../server/db/connection');
    expect(typeof conn.dbTransaction).toBe('function');
  });

  test('progress.js and cleanup.js do not use async BEGIN TRANSACTION via dbRun', () => {
    const progressSrc = fs.readFileSync(path.resolve(__dirname, '../../server/routes/user/progress.js'), 'utf8');
    const cleanupSrc = fs.readFileSync(path.resolve(__dirname, '../../server/services/scan/cleanup.js'), 'utf8');
    expect(progressSrc).not.toMatch(/dbRun\(['"]BEGIN TRANSACTION['"]\)/);
    expect(cleanupSrc).not.toMatch(/dbRun\(['"]BEGIN TRANSACTION['"]\)/);
  });

  test('admin/users.js wraps DELETE + INSERT inside dbTransaction', async () => {
    const attachUsers = require('../../server/routes/admin/users');
    const txCalls = [];
    const executedInTx = [];

    const app = express();
    app.use(express.json());
    const router = express.Router();
    attachUsers(router, {
      dbGet: jest.fn(async () => ({ userId: 'u1', role: 'user' })),
      dbRun: jest.fn(async () => ({ changes: 1 })),
      dbAll: jest.fn(async () => []),
      dbTransaction: jest.fn((fn) => {
        txCalls.push('tx');
        return fn((sql, params) => {
          executedInTx.push({ sql, params });
          return { changes: 1 };
        });
      }),
      log: jest.fn(),
      formatErrorMessage: (e) => e.message,
      getComicsDirectories: () => ['/mock']
    });
    app.use(router);

    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/users/u1/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          access: [{ accessType: 'folder', accessValue: '/mock/A', direct_access: true, child_access: true }]
        })
      });
      expect(res.status).toBe(200);
      expect(txCalls).toHaveLength(1);
      expect(executedInTx.some((e) => e.sql.includes('DELETE FROM user_library_access'))).toBe(true);
      expect(executedInTx.some((e) => e.sql.includes('INSERT INTO user_library_access'))).toBe(true);
    } finally {
      await srv.close();
    }
  });
});

describe('Item 10: Stream/spawn error handlers, RFC 5987 Content-Disposition, SSE end, caps & timeouts', () => {
  test('pages.js uses RFC 5987 Content-Disposition for Unicode/quote filenames and handles stream errors', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-pages-dl-'));
    const unicodeFile = path.join(tmpDir, 'Café "Nightward" #1.cbz');
    fs.writeFileSync(unicodeFile, Buffer.from('PK\x03\x04mockdata'));

    const attachPages = require('../../server/routes/user/pages');
    const app = express();
    app.use((req, res, next) => { req.user = { userId: 'u1', role: 'admin' }; next(); });
    const router = express.Router();
    attachPages(router, {
      dbGet: jest.fn(async () => null),
      dbRun: jest.fn(async () => ({})),
      log: jest.fn(),
      formatErrorMessage: (e) => e.message,
      isPathSafe: () => true,
      resolvePath: (p) => p,
      checkComicAccess: async () => true,
      getComicsDirectories: () => [tmpDir],
      getComicPages: async () => [],
      createId: () => 'id1',
      getMimeFromExt: () => 'image/jpeg',
      requireAuth: (req, res, next) => next()
    });
    app.use(router);

    const srv = await startTestServer(app);
    try {
      const encoded = Buffer.from(unicodeFile, 'utf8').toString('base64');
      const res = await fetch(`${srv.baseUrl}/api/v1/comics/download?path=${encodeURIComponent(encoded)}`);
      expect(res.status).toBe(200);
      const disp = res.headers.get('content-disposition') || '';
      expect(disp).toContain("filename*=UTF-8''");
      expect(disp).toContain(encodeURIComponent('Café "Nightward" #1.cbz').replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`));
      // Verify pages.js attaches error listeners to createReadStream
      const pagesSrc = fs.readFileSync(path.resolve(__dirname, '../../server/routes/user/pages.js'), 'utf8');
      expect(pagesSrc).toMatch(/\.on\(\s*['"]error['"]/);
    } finally {
      await srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('story-arcs.js SSE proxy calls res.end() on upstream connection failure', async () => {
    const attachStoryArcs = require('../../server/routes/user/story-arcs');
    const app = express();
    const router = express.Router();
    // Point at a closed port so upstream fails immediately
    attachStoryArcs(router, {
      getTaggerServiceUrl: () => 'http://127.0.0.1:1',
      requireAdmin: (req, res, next) => next()
    });
    app.use(router);
    const srv = await startTestServer(app);
    try {
      const res = await fetch(`${srv.baseUrl}/api/v1/story-arcs/stream`, {
        signal: AbortSignal.timeout(3000)
      });
      const text = await res.text();
      expect(text).toContain(': keepalive');
    } finally {
      await srv.close();
    }
  });

  test('metadata/archive.js attaches output.on("error", reject)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../server/services/metadata/archive.js'), 'utf8');
    expect(src).toMatch(/output\.on\(\s*['"]error['"]\s*,/);
  });

  test('url-metadata-extractor.js direct fallback enforces timeout signal and streaming byte cap', async () => {
    const dns = require('dns').promises;
    const origFetch = global.fetch;
    jest.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

    let fallbackOpts = null;
    let canceled = false;
    let chunks = 0;
    const bigChunk = new Uint8Array(1024 * 1024); // 1 MB
    global.fetch = jest.fn()
      .mockRejectedValueOnce(new Error('Jina down'))
      .mockImplementationOnce(async (_url, opts) => {
        fallbackOpts = opts;
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/html' }),
          body: {
            getReader() {
              return {
                async read() {
                  if (chunks >= 15) return { done: true, value: undefined };
                  chunks += 1;
                  return { done: false, value: bigChunk };
                },
                async cancel() {
                  canceled = true;
                }
              };
            }
          },
          text: async () => '<html>fallback</html>'
        };
      });

    try {
      const { fetchUrlAsMarkdown } = require('../../server/services/url-metadata-extractor');
      await expect(fetchUrlAsMarkdown('https://example.com/comic-page', { timeoutMs: 2500 }))
        .rejects.toThrow(/size|limit|large|cap|exceed/i);
      expect(fallbackOpts && fallbackOpts.signal).toBeDefined();
      expect(canceled).toBe(true);
      expect(chunks).toBeLessThan(15);
    } finally {
      global.fetch = origFetch;
      jest.restoreAllMocks();
    }
  });
});
