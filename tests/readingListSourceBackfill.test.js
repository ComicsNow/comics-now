/**
 * Provenance backfill for reading_lists.sourceListId: marks pre-existing sync
 * copies so admin prune can tell them apart from lists a user created.
 * Synthetic ids only; in-memory SQLite.
 */
const Database = require('better-sqlite3');
const { backfillReadingListSources } = require('../server/services/readingLists');
const { ensureReadingListSourceColumn } = require('../server/db/schema');

function makeDb() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE reading_lists (id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL,
    description TEXT, sortOrder INTEGER DEFAULT 0, created INTEGER, updated INTEGER)`);
  return {
    db,
    run: async (sql, p = []) => db.prepare(sql).run(...p),
    all: async (sql, p = []) => db.prepare(sql).all(...p)
  };
}

const insert = (db, id, userId, name, created) =>
  db.prepare('INSERT INTO reading_lists (id, userId, name, created) VALUES (?, ?, ?, ?)').run(id, userId, name, created);
const sourceOf = (db, id) => db.prepare('SELECT sourceListId FROM reading_lists WHERE id = ?').get(id).sourceListId;

describe('ensureReadingListSourceColumn', () => {
  test('adds sourceListId once and is idempotent', async () => {
    const { run, all } = makeDb();
    expect(await ensureReadingListSourceColumn({ run, all })).toBe(true);
    expect(await ensureReadingListSourceColumn({ run, all })).toBe(false);
    const cols = (await all("PRAGMA table_info('reading_lists')")).map(c => c.name);
    expect(cols).toContain('sourceListId');
  });
});

describe('backfillReadingListSources', () => {
  let ctx;
  beforeEach(async () => {
    ctx = makeDb();
    await ensureReadingListSourceColumn(ctx);
    insert(ctx.db, 'tpl-a', 'default-user', 'Event A', 1000);
    insert(ctx.db, 'copy-a', 'user-1', 'Event A', 1000);     // sync copy: same name + created
    insert(ctx.db, 'own-a', 'user-2', 'Event A', 2000);      // user's own list sharing the name
    insert(ctx.db, 'own-b', 'user-1', 'My Picks', 1000);     // same created, different name
    insert(ctx.db, 'orphan', 'user-1', 'Gone Event', 500);   // template already deleted
  });

  test('marks only exact name + created matches as sync copies', async () => {
    const dbRun = ctx.run;
    const result = await backfillReadingListSources({ dbRun });
    expect(result.marked).toBe(1);
    expect(sourceOf(ctx.db, 'copy-a')).toBe('tpl-a');
    expect(sourceOf(ctx.db, 'own-a')).toBeNull();
    expect(sourceOf(ctx.db, 'own-b')).toBeNull();
    expect(sourceOf(ctx.db, 'orphan')).toBeNull();
    expect(sourceOf(ctx.db, 'tpl-a')).toBeNull();
  });

  test('is idempotent and never deletes rows', async () => {
    const dbRun = ctx.run;
    await backfillReadingListSources({ dbRun });
    const second = await backfillReadingListSources({ dbRun });
    expect(second.marked).toBe(0);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM reading_lists').get().n).toBe(5);
  });
});
