/**
 * Finite model of reading-list sync (server/services/readingLists.js).
 *
 * State = the rows of the tables sync can touch. Every transition loads the
 * state into a fresh in-memory SQLite database, runs either a simulated
 * user/template edit or the REAL syncDefaultReadingLists, and dumps it back.
 * Only synthetic ids are used (tpl, u1, c1..cN).
 */
const Database = require('better-sqlite3');
const { syncDefaultReadingLists } = require('../../server/services/readingLists');

const TEMPLATE = 'default-user';
const USER = 'u1';
const FIXED_NOW = 1000;

const SCHEMA = `
  CREATE TABLE users (userId TEXT PRIMARY KEY, email TEXT);
  CREATE TABLE reading_lists (id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL,
    description TEXT, sortOrder INTEGER DEFAULT 0, created INTEGER, updated INTEGER, sourceListId TEXT,
    FOREIGN KEY (userId) REFERENCES users(userId) ON DELETE CASCADE);
  CREATE TABLE reading_list_items (listId TEXT NOT NULL, comicId TEXT NOT NULL, addedAt INTEGER,
    sortOrder INTEGER DEFAULT 0, PRIMARY KEY (listId, comicId),
    FOREIGN KEY (listId) REFERENCES reading_lists(id) ON DELETE CASCADE);
  CREATE TABLE user_comic_status (userId TEXT, comicId TEXT, lastReadPage INTEGER,
    PRIMARY KEY (userId, comicId));
  CREATE TABLE progress (comicId TEXT, userId TEXT, deviceId TEXT, lastReadPage INTEGER,
    PRIMARY KEY (comicId, userId, deviceId));
  CREATE TABLE device_progress (comicId TEXT, deviceId TEXT, lastReadPage INTEGER,
    PRIMARY KEY (comicId, deviceId));
`;

const TABLES = {
  reading_lists: 'id, userId, name, sortOrder, created, sourceListId',
  reading_list_items: 'listId, comicId, sortOrder',
  user_comic_status: 'userId, comicId, lastReadPage',
  progress: 'comicId, userId, deviceId, lastReadPage',
  device_progress: 'comicId, deviceId, lastReadPage'
};

function initialState() {
  return {
    reading_lists: [],
    reading_list_items: [],
    user_comic_status: [{ userId: USER, comicId: 'c1', lastReadPage: 7 }],
    progress: [{ comicId: 'c1', userId: USER, deviceId: 'd1', lastReadPage: 7 }],
    device_progress: [{ comicId: 'c1', deviceId: 'd1', lastReadPage: 7 }]
  };
}

function load(state) {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  db.prepare('INSERT INTO users VALUES (?, ?), (?, ?)').run(TEMPLATE, 'local@localhost', USER, 'u1@example.test');
  for (const [table, cols] of Object.entries(TABLES)) {
    const names = cols.split(', ');
    const insert = db.prepare(`INSERT INTO ${table} (${cols}) VALUES (${names.map(() => '?').join(', ')})`);
    for (const row of state[table]) insert.run(...names.map(n => row[n]));
  }
  return db;
}

function dump(db) {
  const state = {};
  for (const [table, cols] of Object.entries(TABLES)) {
    state[table] = db.prepare(`SELECT ${cols} FROM ${table} ORDER BY ${cols}`).all();
  }
  db.close();
  return state;
}

const key = state => JSON.stringify(state);

/** Promise-based runners with the same shape as server/db/connection.js. */
function runners(db) {
  return {
    dbRun: async (sql, params = []) => db.prepare(sql).run(...params),
    dbGet: async (sql, params = []) => db.prepare(sql).get(...params),
    dbAll: async (sql, params = []) => db.prepare(sql).all(...params)
  };
}

function listOf(db, userId, name) {
  return db.prepare('SELECT id FROM reading_lists WHERE userId = ? AND name = ? ORDER BY id').get(userId, name);
}

function ensureList(db, userId, name) {
  const found = listOf(db, userId, name);
  if (found) return found.id;
  const isTemplate = userId === TEMPLATE;
  const id = `${isTemplate ? 'tpl' : 'own'}-${name}`;
  // A user's own list is created at a different moment than the template it may share a name with.
  db.prepare('INSERT INTO reading_lists (id, userId, name, sortOrder, created) VALUES (?, ?, ?, 0, ?)')
    .run(id, userId, name, isTemplate ? FIXED_NOW : FIXED_NOW + 1);
  return id;
}

/** Mirrors POST /api/v1/reading-lists/:id/comics (append at MAX(sortOrder)+1). */
function addComic(db, userId, name, comic) {
  const listId = ensureList(db, userId, name);
  const max = db.prepare('SELECT MAX(sortOrder) AS m FROM reading_list_items WHERE listId = ?').get(listId).m;
  db.prepare('INSERT OR IGNORE INTO reading_list_items (listId, comicId, addedAt, sortOrder) VALUES (?, ?, ?, ?)')
    .run(listId, comic, FIXED_NOW, (max ?? -1) + 1);
}

function removeComic(db, userId, name, comic) {
  const list = listOf(db, userId, name);
  if (list) db.prepare('DELETE FROM reading_list_items WHERE listId = ? AND comicId = ?').run(list.id, comic);
}

/** Mirrors PUT /api/v1/reading-lists/:id/reorder with the current order reversed. */
function reverseOrder(db, userId, name) {
  const list = listOf(db, userId, name);
  if (!list) return;
  const ids = db.prepare('SELECT comicId FROM reading_list_items WHERE listId = ? ORDER BY sortOrder, comicId')
    .all(list.id).map(r => r.comicId).reverse();
  ids.forEach((c, i) => db.prepare('UPDATE reading_list_items SET sortOrder = ? WHERE listId = ? AND comicId = ?').run(i, list.id, c));
}

function buildActions({ names, comics, syncModes }) {
  const acts = [];
  for (const name of names) {
    for (const who of ['tpl', 'user']) {
      for (const comic of comics) {
        acts.push({ op: `${who}Add`, name, comic }, { op: `${who}Remove`, name, comic });
      }
      acts.push({ op: `${who}Reverse`, name });
    }
    acts.push({ op: 'tplDeleteList', name });
  }
  for (const mode of syncModes) acts.push({ op: 'sync', mode });
  return () => acts;
}

async function step(state, action) {
  const db = load(state);
  const who = action.op.startsWith('tpl') ? TEMPLATE : USER;
  if (action.op === 'tplDeleteList') {
    const list = listOf(db, TEMPLATE, action.name);
    if (list) db.prepare('DELETE FROM reading_lists WHERE id = ?').run(list.id);
  } else if (action.op.endsWith('Add')) addComic(db, who, action.name, action.comic);
  else if (action.op.endsWith('Remove')) removeComic(db, who, action.name, action.comic);
  else if (action.op.endsWith('Reverse')) reverseOrder(db, who, action.name);
  else if (action.op === 'sync') {
    const realNow = Date.now;
    Date.now = () => FIXED_NOW;
    try {
      await syncDefaultReadingLists({
        targetUserId: USER, ...runners(db), log: () => {},
        overwrite: action.mode === 'overwrite', prune: action.mode === 'prune'
      });
    } finally {
      Date.now = realNow;
    }
  }
  return dump(db);
}

module.exports = { TEMPLATE, USER, initialState, buildActions, step, key };
