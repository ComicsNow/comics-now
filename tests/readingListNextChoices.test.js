/**
 * GET /reading-lists/next/:comicId answers "what comes next?" for every list
 * holding the comic, in one request.
 */
const express = require('express');
const http = require('http');
const Database = require('better-sqlite3');
const attachReadingListRoutes = require('../server/routes/user/reading-lists');

let db;
let server;
let user;
let authOn;
let blockedComics;

function getChoices(comicId) {
  return new Promise((resolve, reject) => {
    http.get({ port: server.address().port, path: `/api/v1/reading-lists/next/${comicId}` }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve(JSON.parse(body).choices));
    }).on('error', reject);
  });
}

beforeEach((done) => {
  user = { userId: 'user-1', role: 'admin' };
  authOn = false;
  blockedComics = new Set();
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE reading_lists (id TEXT PRIMARY KEY, userId TEXT, name TEXT, sortOrder INTEGER, created INTEGER);
    CREATE TABLE reading_list_items (listId TEXT, comicId TEXT, addedAt INTEGER, sortOrder INTEGER);
    CREATE TABLE comics (id TEXT PRIMARY KEY, name TEXT, path TEXT, publisher TEXT, series TEXT);
    CREATE TABLE user_comic_status (userId TEXT, comicId TEXT, lastReadPage INTEGER, updatedAt INTEGER);
    INSERT INTO comics VALUES ('c1','c1.cbz','mock/c1.cbz','Pub','A'),('c2','c2.cbz','mock/c2.cbz','Pub','B'),('c3','c3.cbz','mock/c3.cbz','Pub','C');
    INSERT INTO reading_lists VALUES ('l1','user-1','One',0,1),('l2','user-1','Two',1,1),('ends','user-1','Ends',2,1),('other','user-2','Other',0,1);
    INSERT INTO reading_list_items VALUES
      ('l1','c1',1,0),('l1','missing-comic',1,1),('l1','c2',1,2),
      ('l2','c2',1,0),('l2','c1',1,1),('l2','c3',1,2),
      ('ends','c3',1,0),('ends','c1',1,1),
      ('other','c1',1,0),('other','c3',1,1);
  `);
  const router = express.Router();
  attachReadingListRoutes(router, {
    requireAuth: (req, res, next) => { req.user = user; next(); },
    requireAdmin: (req, res, next) => next(),
    dbAll: async (sql, params = []) => db.prepare(sql).all(params),
    dbGet: async (sql, params = []) => db.prepare(sql).get(params),
    dbRun: async (sql, params = []) => db.prepare(sql).run(params),
    formatErrorMessage: (error) => error.message,
    checkComicAccess: async ({ comicId }) => !blockedComics.has(comicId),
    getComicsDirectories: () => ['mock'],
    isAuthEnabled: () => authOn
  });
  const app = express();
  app.use(router);
  server = app.listen(0, '127.0.0.1', done);
});

afterEach((done) => { db.close(); server.close(done); });

test('returns my place and the next comic per list, skipping missing comics and finished lists', async () => {
  expect(await getChoices('c1')).toEqual([
    { listId: 'l1', listName: 'One', position: 1, total: 2, next: { id: 'c2', name: 'c2.cbz', publisher: 'Pub', series: 'B' } },
    { listId: 'l2', listName: 'Two', position: 2, total: 3, next: { id: 'c3', name: 'c3.cbz', publisher: 'Pub', series: 'C' } }
  ]);
  expect(db.prepare("SELECT COUNT(*) n FROM reading_list_items WHERE comicId = 'missing-comic'").get().n).toBe(1);
});

test('puts the list I read from most recently first, ignoring the open comic', async () => {
  db.exec("DELETE FROM reading_list_items WHERE listId = 'l1' AND comicId = 'c2'; INSERT INTO reading_list_items VALUES ('l1','c3',1,2)");
  db.exec("INSERT INTO user_comic_status VALUES ('user-1','c1',5,900),('user-1','c2',5,500),('user-2','c3',5,999)");
  expect((await getChoices('c1')).map((c) => c.listId)).toEqual(['l2', 'l1']);
});

test('skips comics a restricted user cannot open', async () => {
  authOn = true;
  user = { userId: 'user-1', role: 'user' };
  blockedComics.add('c3');
  expect((await getChoices('c1')).map((c) => c.listId)).toEqual(['l1']);
});

test('returns no choices for a comic in no list', async () => {
  expect(await getChoices('unknown')).toEqual([]);
});
