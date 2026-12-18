/**
 * Regression: metadata.js -> metadata/merger.js -> gemini-meta/normalizer.js
 * -> metadata.js formed a require cycle. When metadata.js loaded first (as on
 * server startup), the normalizer captured undefined helpers and its
 * try/catch silently skipped every library cleanup rule.
 */
const path = require('path');
const { spawnSync } = require('child_process');
require('../server/services/metadata'); // reproduce the server's load order
const { normalizeGeminiMetadata } = require('../server/services/gemini-meta/normalizer');

const ROOT = path.join(__dirname, '..');

describe('gemini normalizer load order', () => {
  test('applies cleanup rules when metadata.js is loaded first', () => {
    const result = normalizeGeminiMetadata({
      parsed: { Series: 'Mock Series', Title: 'Mock Title', Summary: '<p>Mock summary</p>', Genre: 'Action, action, Comics' }
    });
    expect(result.Summary).toBe('Mock summary');
    expect(result.Genre).toBe('Action, action');
  });

  test('loading the database schema (server startup path) emits no circular-dependency warning', () => {
    const script = "require('./server/db/schema');"; // the server's startup path
    const run = spawnSync(process.execPath, ['--trace-warnings', '-e', `${script} setTimeout(() => process.exit(0), 300);`], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, NODE_OPTIONS: '' }
    });
    expect(run.status).toBe(0);
    expect(run.stderr).not.toMatch(/circular dependency/i);
  });
});
