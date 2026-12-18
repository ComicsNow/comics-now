/**
 * Fonts must be served by Comics Now itself. An external font stylesheet
 * blocks the first paint on a third-party DNS lookup and breaks offline use.
 */
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '../public');
const FONT_DIR = path.join(PUBLIC, 'fonts');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const readCss = () => fs.readFileSync(path.join(FONT_DIR, 'fonts.css'), 'utf8');

describe('self-hosted fonts', () => {
  test('index.html loads no stylesheet or preconnect from another origin', () => {
    const external = (html.match(/<link\b[^>]*>/g) || [])
      .filter(tag => /rel="(stylesheet|preconnect|preload)"/.test(tag) && /href="(https?:)?\/\//.test(tag));
    expect(external).toEqual([]);
    expect(html).toContain('href="fonts/fonts.css"');
  });

  test('every font file referenced is local, present and a real woff2', () => {
    const urls = [...readCss().matchAll(/url\(([^)]+)\)/g)].map(m => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of new Set(urls)) {
      expect(url).toMatch(/^\.\/[a-z0-9-]+\.woff2$/);
      const signature = fs.readFileSync(path.join(FONT_DIR, url)).subarray(0, 4).toString('latin1');
      expect(signature).toBe('wOF2');
    }
  });

  test('keeps the families and weights the UI uses, without blocking text', () => {
    const faces = readCss().match(/@font-face\s*{[^}]*}/g);
    const found = new Set(faces.map(f => [
      f.match(/font-family:\s*'([^']+)'/)[1], f.match(/font-style:\s*(\w+)/)[1], f.match(/font-weight:\s*(\d+)/)[1]
    ].join('/')));
    expect([...found].sort()).toEqual([
      'Anton/normal/400',
      'Roboto Mono/normal/400', 'Roboto Mono/normal/700',
      'Roboto/italic/400', 'Roboto/normal/400', 'Roboto/normal/500', 'Roboto/normal/700',
      'Space Mono/normal/400', 'Space Mono/normal/700'
    ].sort());
    expect(faces.every(f => /font-display:\s*swap/.test(f))).toBe(true);
  });
});
