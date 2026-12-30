const {
  syncDefaultReadingLists,
  syncDefaultReadingListsToAllUsers,
  deleteReadingListGlobally,
  autoSeedNewUserReadingLists
} = require('../server/services/readingLists');

describe('Reading Lists Sync Service', () => {
  let mockDb = {};
  let mockDbRun;
  let mockDbGet;
  let mockDbAll;

  beforeEach(() => {
    mockDb = {
      users: [
        { userId: 'default-user', email: 'local@localhost' },
        { userId: 'user-1', email: 'user1@example.com' },
        { userId: 'user-2', email: 'user2@example.com' }
      ],
      reading_lists: [
        { id: 'list-1', userId: 'default-user', name: 'Nightward Vela', description: 'All nightward', sortOrder: 0, created: 1000, updated: 1000 },
        { id: 'list-2', userId: 'default-user', name: 'Newt-Man', description: 'Spidey', sortOrder: 1, created: 2000, updated: 2000 }
      ],
      reading_list_items: [
        { listId: 'list-1', comicId: 'comic-100', addedAt: 1000, sortOrder: 0 },
        { listId: 'list-1', comicId: 'comic-101', addedAt: 1000, sortOrder: 1 },
        { listId: 'list-2', comicId: 'comic-200', addedAt: 2000, sortOrder: 0 }
      ]
    };

    mockDbAll = jest.fn(async (query, params = []) => {
      if (query.includes('FROM reading_lists WHERE userId = ?')) {
        return mockDb.reading_lists.filter(l => l.userId === params[0]);
      }
      if (query.includes('FROM users WHERE userId != ?')) {
        return mockDb.users.filter(u => u.userId !== params[0]);
      }
      if (query.includes('FROM reading_list_items WHERE listId = ?')) {
        return mockDb.reading_list_items.filter(i => i.listId === params[0]);
      }
      if (query.includes('FROM reading_lists WHERE name = ? OR id = ?')) {
        return mockDb.reading_lists.filter(l => l.name === params[0] || l.id === params[1]);
      }
      return [];
    });

    mockDbGet = jest.fn(async (query, params = []) => {
      if (query.includes('FROM reading_lists WHERE userId = ? AND name = ?')) {
        return mockDb.reading_lists.find(l => l.userId === params[0] && l.name === params[1]) || null;
      }
      if (query.includes('FROM reading_lists WHERE id = ? LIMIT 1')) {
        return mockDb.reading_lists.find(l => l.id === params[0]) || null;
      }
      if (query.includes('COUNT(*) as count FROM reading_lists WHERE userId = ?')) {
        const count = mockDb.reading_lists.filter(l => l.userId === params[0]).length;
        return { count };
      }
      return null;
    });

    mockDbRun = jest.fn(async (query, params = []) => {
      if (query.includes('INSERT INTO reading_lists')) {
        mockDb.reading_lists.push({
          id: params[0],
          userId: params[1],
          name: params[2],
          description: params[3],
          sortOrder: params[4],
          created: params[5],
          updated: params[6]
        });
      }
      if (query.includes('UPDATE reading_lists SET')) {
        const list = mockDb.reading_lists.find(l => l.id === params[3]);
        if (list) {
          list.description = params[0];
          list.sortOrder = params[1];
          list.updated = params[2];
        }
      }
      if (query.includes('DELETE FROM reading_list_items WHERE listId = ?')) {
        mockDb.reading_list_items = mockDb.reading_list_items.filter(i => i.listId !== params[0]);
      }
      if (query.includes('DELETE FROM reading_lists WHERE id = ?')) {
        mockDb.reading_lists = mockDb.reading_lists.filter(l => l.id !== params[0]);
        mockDb.reading_list_items = mockDb.reading_list_items.filter(i => i.listId !== params[0]);
      }
      if (query.includes('DELETE FROM reading_lists WHERE id IN')) {
        mockDb.reading_lists = mockDb.reading_lists.filter(l => !params.includes(l.id));
        mockDb.reading_list_items = mockDb.reading_list_items.filter(i => !params.includes(i.listId));
      }
      if (query.includes('DELETE FROM reading_lists WHERE name = ? OR id = ?')) {
        const name = params[0];
        const id = params[1];
        const listIdsToDelete = mockDb.reading_lists.filter(l => l.name === name || l.id === id).map(l => l.id);
        mockDb.reading_lists = mockDb.reading_lists.filter(l => l.name !== name && l.id !== id);
        mockDb.reading_list_items = mockDb.reading_list_items.filter(i => !listIdsToDelete.includes(i.listId));
      }
      if (query.includes('INSERT INTO reading_list_items') || query.includes('INSERT OR IGNORE INTO reading_list_items')) {
        const isIgnore = query.includes('INSERT OR IGNORE');
        if (query.includes('SELECT')) {
          const targetListId = params[0];
          const addedAt = params[1];
          const sourceListId = params[2];

          const sourceItems = mockDb.reading_list_items.filter(i => i.listId === sourceListId);
          for (const item of sourceItems) {
            const exists = mockDb.reading_list_items.some(
              i => i.listId === targetListId && i.comicId === item.comicId
            );
            if (isIgnore && exists) continue;
            mockDb.reading_list_items.push({
              listId: targetListId,
              comicId: item.comicId,
              addedAt: item.addedAt || addedAt,
              sortOrder: item.sortOrder || 0
            });
          }
        } else {
          const exists = mockDb.reading_list_items.some(
            i => i.listId === params[0] && i.comicId === params[1]
          );
          if (!(isIgnore && exists)) {
            mockDb.reading_list_items.push({
              listId: params[0],
              comicId: params[1],
              addedAt: params[2],
              sortOrder: params[3]
            });
          }
        }
      }
      if (query.includes('UPDATE reading_list_items SET sortOrder = ? WHERE listId = ? AND comicId = ?')) {
        const item = mockDb.reading_list_items.find(
          i => i.listId === params[1] && i.comicId === params[2]
        );
        if (item) item.sortOrder = params[0];
      }
      return { changes: 1 };
    });
  });

  test('syncDefaultReadingLists clones lists from default-user to target user', async () => {
    const result = await syncDefaultReadingLists({
      targetUserId: 'user-1',
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn()
    });

    expect(result.created).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.total).toBe(2);

    const user1Lists = mockDb.reading_lists.filter(l => l.userId === 'user-1');
    expect(user1Lists.length).toBe(2);
    expect(user1Lists.map(l => l.name)).toEqual(['Nightward Vela', 'Newt-Man']);

    const user1ListIds = user1Lists.map(l => l.id);
    const user1Items = mockDb.reading_list_items.filter(i => user1ListIds.includes(i.listId));
    expect(user1Items.length).toBe(3);
  });

  test('syncDefaultReadingLists skips existing lists with same name when overwrite=false', async () => {
    // Pre-populate one list for user-1
    mockDb.reading_lists.push({
      id: 'existing-list',
      userId: 'user-1',
      name: 'Nightward Vela',
      description: 'Custom',
      sortOrder: 0,
      created: 500,
      updated: 500
    });

    const result = await syncDefaultReadingLists({
      targetUserId: 'user-1',
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn()
    });

    expect(result.created).toBe(1); // Only Newt-Man created
    expect(result.skipped).toBe(1); // Nightward skipped
  });

  test('syncDefaultReadingLists additively adds missing items and aligns sortOrder on existing lists when overwrite=false without removing user items', async () => {
    mockDb.reading_lists.push({
      id: 'existing-list',
      userId: 'user-1',
      name: 'Nightward Vela',
      description: 'Custom',
      sortOrder: 0,
      created: 500,
      updated: 500
    });
    // User already has comic-100 with an outdated sortOrder (9) plus a custom comic-999
    mockDb.reading_list_items.push(
      { listId: 'existing-list', comicId: 'comic-100', addedAt: 500, sortOrder: 9 },
      { listId: 'existing-list', comicId: 'comic-999', addedAt: 600, sortOrder: 10 }
    );

    await syncDefaultReadingLists({
      targetUserId: 'user-1',
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn()
    });

    const items = mockDb.reading_list_items.filter(i => i.listId === 'existing-list');
    // Should contain comic-100 (sortOrder aligned to 0), newly added comic-101 (sortOrder 1), and preserved custom comic-999
    expect(items.map(i => i.comicId).sort()).toEqual(['comic-100', 'comic-101', 'comic-999']);
    expect(items.find(i => i.comicId === 'comic-100').sortOrder).toBe(0);
    expect(items.find(i => i.comicId === 'comic-101').sortOrder).toBe(1);
    expect(items.find(i => i.comicId === 'comic-999').sortOrder).toBe(10);
  });

  test('syncDefaultReadingLists overwrites existing lists when overwrite=true', async () => {
    // Pre-populate an outdated list for user-1
    mockDb.reading_lists.push({
      id: 'existing-list',
      userId: 'user-1',
      name: 'Nightward Vela',
      description: 'Old description',
      sortOrder: 5,
      created: 500,
      updated: 500
    });
    mockDb.reading_list_items.push({
      listId: 'existing-list',
      comicId: 'comic-999',
      addedAt: 500,
      sortOrder: 0
    });

    const result = await syncDefaultReadingLists({
      targetUserId: 'user-1',
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn(),
      overwrite: true
    });

    expect(result.created).toBe(1); // Newt-Man created
    expect(result.updated).toBe(1); // Nightward updated
    expect(result.skipped).toBe(0);

    const updatedList = mockDb.reading_lists.find(l => l.id === 'existing-list');
    expect(updatedList.description).toBe('All nightward');

    // Rule 1: overwrite merges template comics but never removes the user's own comic-999
    const updatedItems = mockDb.reading_list_items.filter(i => i.listId === 'existing-list');
    expect(updatedItems.map(i => i.comicId).sort()).toEqual(['comic-100', 'comic-101', 'comic-999']);
    expect(mockDbRun.mock.calls.some(([sql]) => /DELETE FROM reading_list_items/.test(sql))).toBe(false);
  });

  test('syncDefaultReadingLists prunes obsolete lists when prune=true', async () => {
    // Pre-populate an obsolete list
    mockDb.reading_lists.push({
      id: 'obsolete-list',
      userId: 'user-1',
      name: 'Obsolete List',
      description: 'No longer exists in default-user',
      sortOrder: 0
    });

    const result = await syncDefaultReadingLists({
      targetUserId: 'user-1',
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn(),
      prune: true
    });

    expect(result.pruned).toBe(1);
    expect(mockDb.reading_lists.find(l => l.id === 'obsolete-list')).toBeUndefined();
  });

  test('syncDefaultReadingListsToAllUsers syncs to all non-default users', async () => {
    const result = await syncDefaultReadingListsToAllUsers({
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn()
    });

    expect(result.usersCount).toBe(2);
    expect(result.totalCreated).toBe(4); // 2 lists x 2 users
  });

  test('deleteReadingListGlobally deletes list across all users', async () => {
    mockDb.reading_lists.push({
      id: 'user1-list',
      userId: 'user-1',
      name: 'Nightward Vela'
    });

    const result = await deleteReadingListGlobally({
      identifier: 'Nightward Vela',
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn()
    });

    expect(result.deletedCount).toBe(2); // default-user list and user-1 list
    expect(mockDb.reading_lists.filter(l => l.name === 'Nightward Vela').length).toBe(0);
  });

  test('autoSeedNewUserReadingLists seeds if user has 0 lists', async () => {
    await autoSeedNewUserReadingLists({
      userId: 'user-1',
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn()
    });

    const user1Lists = mockDb.reading_lists.filter(l => l.userId === 'user-1');
    expect(user1Lists.length).toBe(2);
  });

  test('autoSeedNewUserReadingLists does not seed if user already has lists', async () => {
    mockDb.reading_lists.push({
      id: 'existing-1',
      userId: 'user-1',
      name: 'My Custom List'
    });

    await autoSeedNewUserReadingLists({
      userId: 'user-1',
      dbRun: mockDbRun,
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      log: jest.fn()
    });

    // Should still only have that 1 list
    const user1Lists = mockDb.reading_lists.filter(l => l.userId === 'user-1');
    expect(user1Lists.length).toBe(1);
  });
});
