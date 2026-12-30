const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// Folders on one person's computer. Code must work out its own location instead.
const MACHINE_PATH = /\/(?:opt\/comics-now|home\/(?!node\b|user\b)[a-z]+)\b/;

describe('tracked files', () => {
  test('contain no paths from one computer', () => {
    const files = execFileSync('git', ['ls-files', 'bin', 'server', 'scripts', 'mcp', 'tagger', 'docs', 'tests'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter((name) => /\.(js|py|md|sh|json|ya?ml)$/.test(name) && name !== 'tests/noMachinePaths.test.js')
      .filter((name) => fs.existsSync(path.join(ROOT, name)));
    const found = files.filter((name) => MACHINE_PATH.test(fs.readFileSync(path.join(ROOT, name), 'utf8')));
    expect(found).toEqual([]);
  });
});
