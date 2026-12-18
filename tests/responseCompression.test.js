/**
 * Text responses (library JSON, app bundle, page) are compressed. Live event
 * streams, partial downloads and already-compressed files are left alone.
 */
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { createCompression } = require('../server/middleware/compression');

const LIBRARY = { comics: Array.from({ length: 500 }, (_, i) => ({ id: `mock-${i}`, name: `mock-comic-${i}.cbz` })) };
const BINARY = Buffer.alloc(8192, 7);

let server;

function request(urlPath, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, path: urlPath, headers, method }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

beforeAll((done) => {
  const app = express();
  app.use(createCompression());
  app.get('/library', (req, res) => res.json(LIBRARY));
  app.get('/small', (req, res) => res.json({ ok: true }));
  app.get('/comic', (req, res) => res.type('application/octet-stream').send(BINARY));
  app.get('/cover', (req, res) => res.type('image/jpeg').send(BINARY));
  app.get('/text', (req, res) => res.type('text/plain').send('mock text '.repeat(1000)));
  app.get('/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.write(':ok\n\n');
    res.write(`data: ${'x'.repeat(4096)}\n\n`);
    // Deliberately left open: the first event must arrive before the stream ends.
  });
  server = app.listen(0, '127.0.0.1', done);
});

afterAll((done) => {
  server.closeAllConnections();
  server.close(done);
});

test('the library is gzipped and unpacks to the same data', async () => {
  const res = await request('/library', { 'Accept-Encoding': 'gzip' });
  expect(res.headers['content-encoding']).toBe('gzip');
  expect(res.headers.vary).toMatch(/accept-encoding/i);
  expect(JSON.parse(zlib.gunzipSync(res.body))).toEqual(LIBRARY);
  expect(res.body.length).toBeLessThan(JSON.stringify(LIBRARY).length / 3);
});

test('clients without gzip support and tiny replies get plain responses', async () => {
  const plain = await request('/library');
  expect(plain.headers['content-encoding']).toBeUndefined();
  expect(JSON.parse(plain.body)).toEqual(LIBRARY);
  const small = await request('/small', { 'Accept-Encoding': 'gzip' });
  expect(small.headers['content-encoding']).toBeUndefined();
});

test.each(['/comic', '/cover'])('%s keeps its size header and is not recompressed', async (urlPath) => {
  const res = await request(urlPath, { 'Accept-Encoding': 'gzip' });
  expect(res.headers['content-encoding']).toBeUndefined();
  expect(res.headers['content-length']).toBe(String(BINARY.length));
  expect(res.body.equals(BINARY)).toBe(true);
});

test('partial (Range) requests are not compressed', async () => {
  const res = await request('/text', { 'Accept-Encoding': 'gzip', Range: 'bytes=0-99' });
  expect(res.headers['content-encoding']).toBeUndefined();
});

test('live event streams are delivered immediately and uncompressed', async () => {
  const first = await new Promise((resolve, reject) => {
    const req = http.get({ port: server.address().port, path: '/events', headers: { 'Accept-Encoding': 'gzip' } }, (res) => {
      res.once('data', (chunk) => { resolve({ headers: res.headers, text: chunk.toString() }); req.destroy(); });
    });
    req.on('error', reject);
  });
  expect(first.headers['content-encoding']).toBeUndefined();
  expect(first.text).toContain(':ok');
});

test('the server installs compression before its routes', () => {
  const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  const at = source.indexOf('app.use(createCompression())');
  expect(at).toBeGreaterThan(-1);
  expect(at).toBeLessThan(source.indexOf('createConfiguredApiRouter()'));
  expect(at).toBeLessThan(source.indexOf('createStaticRouter({'));
});
