/**
 * Generic bounded explicit-state model checker.
 *
 * Breadth-first exploration of every action sequence up to `maxDepth`,
 * de-duplicating states by their canonical key. Because the search is BFS,
 * the first counterexample found for each property is a shortest trace.
 */

/**
 * @param {Object} spec
 * @param {*} spec.initial - Initial state value
 * @param {Function} spec.actions - (state) => Array<action> enabled in state
 * @param {Function} spec.step - async (state, action) => nextState
 * @param {Function} spec.key - (state) => string canonical key
 * @param {Function} spec.check - async (pre, action, post) => Array<{ property, message }>
 * @param {number} spec.maxDepth - Bound on trace length
 * @param {number} [spec.maxStates=Infinity] - Safety cap on distinct states
 * @returns {Promise<{ statesExplored, transitions, depthReached, truncated, counterexamples }>}
 */
async function explore(spec) {
  const { initial, actions, step, key, check, maxDepth, maxStates = Infinity } = spec;

  const visited = new Set([key(initial)]);
  const counterexamples = new Map();
  let frontier = [{ state: initial, trace: [] }];
  let transitions = 0;
  let depthReached = 0;
  let truncated = false;

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const next = [];
    for (const node of frontier) {
      for (const action of actions(node.state)) {
        const post = await step(node.state, action);
        transitions++;
        const trace = [...node.trace, action];

        for (const violation of await check(node.state, action, post)) {
          if (!counterexamples.has(violation.property)) {
            counterexamples.set(violation.property, { ...violation, trace, state: post });
          }
        }

        const k = key(post);
        if (visited.has(k)) continue;
        if (visited.size >= maxStates) {
          truncated = true;
          continue;
        }
        visited.add(k);
        next.push({ state: post, trace });
      }
    }
    frontier = next;
    depthReached = depth + 1;
  }

  return {
    statesExplored: visited.size,
    transitions,
    depthReached,
    truncated,
    counterexamples: [...counterexamples.values()]
  };
}

/** Render a counterexample trace as a readable, numbered list. */
function formatTrace(counterexample) {
  const steps = counterexample.trace.map((a, i) => `  ${i + 1}. ${JSON.stringify(a)}`);
  return [`[${counterexample.property}] ${counterexample.message}`, ...steps].join('\n');
}

module.exports = { explore, formatTrace };
