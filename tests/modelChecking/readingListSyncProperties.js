/**
 * Safety properties checked on every sync transition. Each one encodes a
 * rule from CLAUDE.md ("Core Reading List & Data Preservation Rules").
 */
const { TEMPLATE, USER, step, key } = require('./readingListSyncModel');

const PROGRESS_TABLES = ['user_comic_status', 'progress', 'device_progress'];

const listsOf = (state, userId) => state.reading_lists.filter(l => l.userId === userId);
const itemsOf = (state, listId) => state.reading_list_items.filter(i => i.listId === listId);
const itemKeys = (state, userId) => {
  const ids = new Set(listsOf(state, userId).map(l => l.id));
  return state.reading_list_items.filter(i => ids.has(i.listId)).map(i => `${i.listId}/${i.comicId}`);
};
const templateRows = state => {
  const ids = new Set(listsOf(state, TEMPLATE).map(l => l.id));
  return JSON.stringify([listsOf(state, TEMPLATE), state.reading_list_items.filter(i => ids.has(i.listId))]);
};

const templateIds = state => new Set(listsOf(state, TEMPLATE).map(l => l.id));

/**
 * Rule 1: never delete a list the user created. The only list sync may remove
 * is its own copy (sourceListId set) whose template list no longer exists.
 */
function noListDeleted(pre, post) {
  const after = new Set(listsOf(post, USER).map(l => l.id));
  const tpl = templateIds(post);
  const lost = listsOf(pre, USER)
    .filter(l => !after.has(l.id))
    .filter(l => !(l.sourceListId && !tpl.has(l.sourceListId)));
  return lost.length ? `deleted user list(s): ${lost.map(l => l.name).join(', ')}` : null;
}

/** Rule 1: never remove a comic from a user's reading list that still exists. */
function noItemRemoved(pre, post) {
  const surviving = new Set(listsOf(post, USER).map(l => l.id));
  const after = new Set(itemKeys(post, USER));
  const lost = itemKeys(pre, USER)
    .filter(k => surviving.has(k.split('/')[0]))
    .filter(k => !after.has(k));
  return lost.length ? `removed item(s): ${lost.join(', ')}` : null;
}

/** A list the user owns (no sourceListId) must never be relabelled as a sync copy. */
function ownListsStayOwned(pre, post) {
  const owned = new Set(listsOf(pre, USER).filter(l => !l.sourceListId).map(l => l.id));
  const relabelled = listsOf(post, USER).filter(l => owned.has(l.id) && l.sourceListId);
  return relabelled.length ? `user-owned list(s) marked as copies: ${relabelled.map(l => l.name).join(', ')}` : null;
}

/** Prune must remove every sync copy whose template list is gone. */
function pruneRemovesOrphanCopies(pre, post, action) {
  if (action.mode !== 'prune') return null;
  const tpl = templateIds(post);
  const orphans = listsOf(post, USER).filter(l => l.sourceListId && !tpl.has(l.sourceListId));
  return orphans.length ? `orphan sync copies left: ${orphans.map(l => l.name).join(', ')}` : null;
}

/** Rule 2: progress tables are never modified. */
function progressUntouched(pre, post) {
  const changed = PROGRESS_TABLES.filter(t => JSON.stringify(pre[t]) !== JSON.stringify(post[t]));
  return changed.length ? `progress changed in: ${changed.join(', ')}` : null;
}

/** Sync reads the template, it must never write to it. */
function templateUntouched(pre, post) {
  return templateRows(pre) === templateRows(post) ? null : 'template (default-user) lists were modified';
}

/** Rule 6: every template comic is present in the user's copy with the template sortOrder. */
function parity(pre, post) {
  for (const tpl of listsOf(post, TEMPLATE)) {
    const copy = listsOf(post, USER).find(l => l.name === tpl.name);
    if (!copy) return `user has no list named "${tpl.name}"`;
    const userItems = new Map(itemsOf(post, copy.id).map(i => [i.comicId, i.sortOrder]));
    for (const item of itemsOf(post, tpl.id)) {
      if (!userItems.has(item.comicId)) return `"${tpl.name}" missing ${item.comicId}`;
      if (userItems.get(item.comicId) !== item.sortOrder) {
        return `"${tpl.name}" ${item.comicId} sortOrder ${userItems.get(item.comicId)} != template ${item.sortOrder}`;
      }
    }
  }
  return null;
}

/** Order must stay unambiguous: sync must not create two items with the same sortOrder. */
function unambiguousOrder(pre, post) {
  const ties = state => listsOf(state, USER).filter(l => {
    const orders = itemsOf(state, l.id).map(i => i.sortOrder);
    return new Set(orders).size !== orders.length;
  }).map(l => l.id);
  const before = new Set(ties(pre));
  const fresh = ties(post).filter(id => !before.has(id));
  return fresh.length ? `sync created duplicate sortOrder in: ${fresh.join(', ')}` : null;
}

const PROPERTIES = {
  'rule1-no-list-deleted': noListDeleted,
  'rule1-no-item-removed': noItemRemoved,
  'own-lists-stay-owned': ownListsStayOwned,
  'prune-removes-orphan-copies': pruneRemovesOrphanCopies,
  'rule2-progress-untouched': progressUntouched,
  'template-untouched': templateUntouched,
  'rule6-parity': parity,
  'order-unambiguous': unambiguousOrder
};

/** Checks every property on a sync transition, plus idempotence (sync∘sync = sync). */
async function checkSync(pre, action, post) {
  if (action.op !== 'sync') return [];
  const violations = [];
  for (const [property, fn] of Object.entries(PROPERTIES)) {
    const message = fn(pre, post, action);
    if (message) violations.push({ property, message });
  }
  const again = await step(post, action);
  if (key(again) !== key(post)) violations.push({ property: 'idempotent', message: 'second sync changed state' });
  return violations;
}

module.exports = { checkSync, PROPERTIES };
