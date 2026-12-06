'use strict';

const http = require('http');
const express = require('express');
const fs = require('fs');
const path = require('path');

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

describe('Item 2: Publisher logos admin & CSRF protection and alias removal', () => {
  test('server/routes/index.js does not mount /publishers/logos alias', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../server/routes/index.js'),
      'utf8'
    );
    expect(src).not.toContain("'/publishers/logos'");
    expect(src).not.toContain('"/publishers/logos"');
  });

  test('publisherLogosRouter enforces requireAdmin and originCsrfGuard directly', async () => {
    jest.resetModules();
    const configMod = require('../../server/config');
    jest.spyOn(configMod, 'isAuthEnabled').mockReturnValue(true);
    jest.spyOn(configMod, 'getCorsConfig').mockReturnValue({ enabled: false, allowedOrigins: [] });

    const publisherLogosRouter = require('../../server/routes/admin/publisher-logos');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.user = { userId: 'u1', role: req.headers['x-mock-role'] || 'user' };
      next();
    });
    app.use('/api/admin/publishers/logos', publisherLogosRouter);

    const srv = await startTestServer(app);
    try {
      const rUser = await fetch(`${srv.baseUrl}/api/admin/publishers/logos`, {
        headers: { 'x-mock-role': 'user' }
      });
      expect(rUser.status).toBe(403);

      const rCsrf = await fetch(`${srv.baseUrl}/api/admin/publishers/logos/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-mock-role': 'admin',
          'Cookie': 'CF_Authorization=mock',
          'Origin': 'https://evil.example'
        },
        body: JSON.stringify({ publisher: 'DC', data: 'abc' })
      });
      expect(rCsrf.status).toBe(403);
    } finally {
      await srv.close();
      jest.restoreAllMocks();
    }
  });
});
