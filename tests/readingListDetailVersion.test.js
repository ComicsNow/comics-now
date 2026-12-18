/**
 * Every reading list carries a detailVersion in both the overview and the
 * detail response. The app compares them to skip lists that did not change.
 */
const express = require('express');
const http = require('http');
const Database = require('better-sqlite3');
const attachCrudRoutes = require('../server/routes/user/reading-lists/crud');

let db;
let server;
let user;
let authOn;
let blockedComics;

function get(urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ port: server.address().port, path: urlPath }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve(JSON.parse(body)));
    }).on('error', reject);
  });
}

const overviewVersions = async () => {
  const { lists } = await get('/api/v1/reading-lists');
  return Object.fromEntries(lists.map((list) => [list.id, list.detailVersion]));
};
const detailVersion = async (id) => (await get(`/api/v1/reading-lists/${id}`)).detailVersion;

beforeEach((done) => {
  user = { userId: 'user-1', role: 'admin' };
  authOn = false;
  blockedComics = new Set();
  db = new Database(':memory:');
  db.exec(`
    CREATE TABLE reading_lists (id TEXT PRIMARY KEY, userId TEXT, name TEXT, description TEXT, sortOrder INTEGER, created INTEGER, updated INTEGER, sourceListId TEXT);
    CREATE TABLE reading_list_items (listId TEXT, comicId TEXT, addedAt INTEGER, sortOrder INTEGER);
    CREATE TABLE comics (id TEXT PRIMARY KEY, path TEXT, publisher TEXT, series TEXT, thumbnailPath TEXT, totalPages INTEGER);
    CREATE TABLE user_comic_status (userId TEXT, comicId TEXT, lastReadPage INTEGER, totalPages INTEGER);
    INSERT INTO comics VALUES ('c1','mock/c1.cbz','Pub','A','t1',20),('c2','mock/c2.cbz','Pub','B','t2',20),('c3','mock/c3.cbz','Pub','C','t3',20);
    INSERT INTO reading_lists VALUES ('l1','user-1','One','',0,1,1,NULL),('l2','user-1','Two','',1,1,1,NULL),('empty','user-1','Empty','',2,1,1,NULL);
    INSERT INTO reading_list_items VALUES ('l1','c1',1,0),('l1','c2',1,1),('l1','deleted-comic',1,2),('l2','c3',1,0);
  `);
  const router = express.Router();
  attachCrudRoutes(router, {
    requireAuth: (req, res, next) => { req.user = user; next(); },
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

const asRestrictedUser = () => { authOn = true; user = { userId: 'user-1', role: 'user' }; };

test.each([['an admin', () => {}], ['a restricted user', asRestrictedUser]])('overview and detail agree for %s', async (_, setup) => {
  setup();
  db.exec("INSERT INTO user_comic_status VALUES ('user-1','c1',4,20)");
  const versions = await overviewVersions();
  for (const id of ['l1', 'l2', 'empty']) {
    expect(versions[id]).toEqual(expect.any(String));
    expect(await detailVersion(id)).toBe(versions[id]);
  }
  expect(await overviewVersions()).toEqual(versions);
});

test.each([
  ['reading a page', "INSERT INTO user_comic_status VALUES ('user-1','c1',5,20)"],
  ['reordering comics', "UPDATE reading_list_items SET sortOrder = 1 - sortOrder WHERE listId = 'l1' AND comicId IN ('c1','c2')"],
  ['adding a comic', "INSERT INTO reading_list_items VALUES ('l1','c3',2,3)"],
  ['swapping a comic', "UPDATE reading_list_items SET comicId = 'c3' WHERE comicId = 'c2'"],
  ['renaming the list', "UPDATE reading_lists SET name = 'Renamed' WHERE id = 'l1'"]
])('%s changes only that list', async (_, sql) => {
  const before = await overviewVersions();
  db.exec(sql);
  const after = await overviewVersions();
  expect(after.l1).not.toBe(before.l1);
  expect(after.l2).toBe(before.l2);
  expect(await detailVersion('l1')).toBe(after.l1);
});

test('another person reading does not change my lists', async () => {
  const before = await overviewVersions();
  db.exec("INSERT INTO user_comic_status VALUES ('user-2','c1',5,20)");
  expect(await overviewVersions()).toEqual(before);
});

test('losing access to a comic changes the list', async () => {
  asRestrictedUser();
  const before = await overviewVersions();
  blockedComics.add('c2');
  const after = await overviewVersions();
  expect(after.l1).not.toBe(before.l1);
  expect(await detailVersion('l1')).toBe(after.l1);
});
