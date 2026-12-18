/**
 * Bounded model checking of reading-list sync against the CLAUDE.md
 * data-preservation rules. Explores every interleaving of template edits,
 * user edits and syncs up to a fixed depth over a small synthetic universe,
 * and reports the shortest counterexample trace for each violated property.
 *
 * Deepen locally with MODEL_CHECK_DEPTH=5 (slower; default keeps CI fast).
 */
const { explore, formatTrace } = require('./explorer');
const model = require('./readingListSyncModel');
const { checkSync } = require('./readingListSyncProperties');

const DEPTH = Number(process.env.MODEL_CHECK_DEPTH) || 4;

async function check(mode, { names = ['A', 'B'], comics = ['c1', 'c2'], maxDepth = DEPTH } = {}) {
  return explore({
    initial: model.initialState(),
    actions: model.buildActions({ names, comics, syncModes: [mode] }),
    step: model.step,
    key: model.key,
    check: checkSync,
    maxDepth,
    maxStates: 100000
  });
}

const report = result => result.counterexamples.map(formatTrace).join('\n\n');
const violated = result => result.counterexamples.map(c => c.property).sort();

describe('reading-list sync model check', () => {
  jest.setTimeout(120000);

  test('explorer finds a shortest counterexample in a toy counter model', async () => {
    const result = await explore({
      initial: 0,
      actions: () => ['inc', 'dec'],
      step: async (n, a) => (a === 'inc' ? n + 1 : n - 1),
      key: String,
      check: async (pre, a, post) => (post === 3 ? [{ property: 'never-3', message: 'hit 3' }] : []),
      maxDepth: 5
    });
    expect(result.counterexamples).toHaveLength(1);
    expect(result.counterexamples[0].trace).toEqual(['inc', 'inc', 'inc']);
    expect(result.truncated).toBe(false);
  });

  test('additive sync (default) satisfies every property exhaustively', async () => {
    const result = await check('additive');
    expect(result.truncated).toBe(false);
    expect(result.statesExplored).toBeGreaterThan(500);
    expect(report(result)).toBe('');
  });

  test('additive sync keeps order unambiguous when user and template both append', async () => {
    const result = await check('additive', { names: ['A'], comics: ['c1', 'c2', 'c3'] });
    expect(result.truncated).toBe(false);
    expect(report(result)).toBe('');
  });

  // Destructive admin modes: kept as non-vacuity checks — the checker must catch them.
  test('overwrite mode is caught removing user-added comics (Rule 1)', async () => {
    const result = await check('overwrite', { maxDepth: 3 });
    expect(violated(result)).toContain('rule1-no-item-removed');
    expect(violated(result)).not.toContain('rule2-progress-untouched');
  });

  test('prune mode is caught deleting user-created lists (Rule 1)', async () => {
    const result = await check('prune', { maxDepth: 3 });
    expect(violated(result)).toContain('rule1-no-list-deleted');
    expect(violated(result)).not.toContain('rule2-progress-untouched');
  });
});
