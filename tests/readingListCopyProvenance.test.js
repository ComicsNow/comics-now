/**
 * Lists propagated to other users by the create routes must record their
 * source template (default-user) so admin prune can identify sync copies.
 * Copies an admin pushes from their own list stay unmarked (user-owned).
 */
const attachReadingLists = require('../server/routes/user/reading-lists');

function setup() {
  const routes = {};
  const register = method => jest.fn((path, ...args) => { routes[`${method} ${path}`] = args[args.length - 1]; });
  const router = { get: register('GET'), post: register('POST'), put: register('PUT'), delete: register('DELETE') };
  const deps = {
    requireAuth: (req, res, next) => next(),
    dbGet: jest.fn(),
    dbRun: jest.fn().mockResolvedValue({ changes: 1 }),
    dbAll: jest.fn(async sql => (/FROM users WHERE userId != \?/.test(sql) ? [{ userId: 'user-1' }] : [])),
    createId: jest.fn(str => `id-${str}`),
    formatErrorMessage: jest.fn(err => err.message),
    validateComicId: jest.fn(id => ({ valid: true, sanitized: id })),
    log: jest.fn()
  };
  attachReadingLists(router, deps);
  return { routes, deps };
}

const res = () => ({ json: jest.fn(), status: jest.fn().mockReturnThis() });

/** Find the INSERT that created user-1's copy and return [sourceListId, ownListId]. */
function copyInsert(deps) {
  const call = deps.dbRun.mock.calls.find(([sql, params]) =>
    /INSERT OR IGNORE INTO reading_lists/.test(sql) && params.includes('user-1'));
  expect(call).toBeDefined();
  expect(call[0]).toMatch(/sourceListId/);
  return call[1];
}

describe('reading list copy provenance', () => {
  test('template list created by default-user marks copies with its id', async () => {
    const { routes, deps } = setup();
    const r = res();
    await routes['POST /api/v1/reading-lists']({ user: { userId: 'default-user', role: 'admin' }, body: { name: 'Event A' } }, r);
    const { listId } = r.json.mock.calls[0][0];
    expect(copyInsert(deps)).toContain(listId);
  });

  test('admin syncToAll from their own list leaves copies user-owned', async () => {
    const { routes, deps } = setup();
    const r = res();
    await routes['POST /api/v1/reading-lists']({ user: { userId: 'admin-1', role: 'admin' }, body: { name: 'Picks', syncToAll: true } }, r);
    const params = copyInsert(deps);
    expect(params[params.length - 1]).toBeNull();
  });

  test('bulk create by default-user marks each copy with its template id', async () => {
    const { routes, deps } = setup();
    const r = res();
    await routes['POST /api/v1/reading-lists/bulk']({ user: { userId: 'default-user', role: 'admin' }, body: { lists: [{ name: 'Event B' }] } }, r);
    const { listId } = r.json.mock.calls[0][0].created[0];
    expect(copyInsert(deps)).toContain(listId);
  });
});
