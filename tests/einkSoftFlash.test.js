/**
 * @jest-environment jsdom
 *
 * The e-ink anti-ghosting refresh is one brief white blink. It must never go
 * black, and rapid page turns must merge into a single blink.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const BLINK_MS = 120;

function loadFlash() {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/core/dom-utils.js'), 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+\{[\s\S]*?\};?/g, '')
    .replace(/export\s+/g, '');
  const sandbox = { window: {}, document, console, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox.triggerEinkFlash;
}

const overlay = () => document.getElementById('eink-flash-overlay');

describe('soft e-ink refresh', () => {
  let flash;

  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = '';
    flash = loadFlash();
  });

  afterEach(() => jest.useRealTimers());

  test('blinks white, never black, then hides', () => {
    flash('color');
    for (let elapsed = 0; elapsed < BLINK_MS; elapsed += 10) {
      expect(overlay().style.backgroundColor).toBe('white');
      expect(overlay().style.opacity).toBe('1');
      jest.advanceTimersByTime(10);
    }
    expect(overlay().style.opacity).toBe('0');
    expect(overlay().style.backgroundColor).toBe('white');
  });

  test('a second call during a blink extends it instead of ending early', () => {
    flash('color');
    jest.advanceTimersByTime(BLINK_MS - 20);
    flash('color');
    jest.advanceTimersByTime(BLINK_MS - 20);
    expect(overlay().style.opacity).toBe('1');
    jest.advanceTimersByTime(20);
    expect(overlay().style.opacity).toBe('0');
    expect(jest.getTimerCount()).toBe(0);
  });

  test('does nothing when e-ink mode is off', () => {
    flash('none');
    expect(overlay()).toBeNull();
  });

  test('the overlay base color in the stylesheet is white', () => {
    const css = fs.readFileSync(path.join(__dirname, '../public/style.css'), 'utf8');
    const rule = css.match(/#eink-flash-overlay\s*\{([^}]*)\}/)[1];
    expect(rule).toMatch(/background-color:\s*white/);
  });
});
