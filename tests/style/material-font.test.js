const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const HTML_PATH = path.join(ROOT, 'public', 'index.html');
const CSS_PATH = path.join(ROOT, 'public', 'style.css');
const SERVER_PATH = path.join(ROOT, 'server.js');

describe('Material Design Typography (Roboto & Non-blocking Font Loading)', () => {
  let html;
  let css;
  let server;

  beforeAll(() => {
    html = fs.readFileSync(HTML_PATH, 'utf8');
    css = fs.readFileSync(CSS_PATH, 'utf8');
    server = fs.readFileSync(SERVER_PATH, 'utf8');
  });

  it('loads self-hosted Roboto and Roboto Mono from public/index.html', () => {
    const fontsCss = fs.readFileSync(path.join(ROOT, 'public', 'fonts', 'fonts.css'), 'utf8');
    expect(html).toMatch(/<link rel="stylesheet" href="fonts\/fonts\.css">/);
    expect(fontsCss).toMatch(/font-family: 'Roboto';/);
    expect(fontsCss).toMatch(/font-family: 'Roboto Mono';/);
  });

  it('configures Material Design recommended typography in public/style.css tokens with system fallbacks', () => {
    expect(css).toMatch(/--font-body:[^;]*Roboto/);
    expect(css).toMatch(/--font-display:[^;]*Roboto/);
    expect(css).toMatch(/--font-mono:[^;]*Roboto Mono/);
  });

  it('applies Material Design font-body to document body', () => {
    expect(css).toMatch(/body\s*\{[^}]*font-family:[^;]*(?:var\(--font-body\)|'Roboto'|Roboto)/);
  });

  it('allows Google Fonts domains in Content-Security-Policy to prevent blocking or timeouts', () => {
    expect(server).toMatch(/"style-src":\s*\[[^\]]*fonts\.googleapis\.com/);
    expect(server).toMatch(/"font-src":\s*\[[^\]]*fonts\.gstatic\.com/);
  });
});
