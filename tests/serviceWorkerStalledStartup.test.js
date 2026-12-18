/**
 * @jest-environment node
 *
 * Opening the app on a connection that accepts requests but never answers must
 * fall back to the saved copy quickly, while a working connection still gets
 * the newest page.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ORIGIN = 'http://localhost:3000';
const SHELL = `${ORIGIN}/index.html`;
const JSZIP = `${ORIGIN}/jszip.min.js`;

const reply = (name, extra = {}) => ({
  name, ok: true, status: 200, type: 'basic', headers: { get: () => 'text/html' }, clone() { return this; }, ...extra
});

function loadWorker({ saved = {}, network }) {
  const listeners = new Map();
  const store = new Map(Object.entries(saved));
  const keyOf = (req) => (typeof req === 'string' ? req : req.url);
  const cache = {
    match: async (req) => store.get(keyOf(req)),
    put: async (req, res) => { store.set(keyOf(req), res); },
    keys: async () => [...store.keys()].map((url) => ({ url }))
  };
  const sandbox = {
    location: { origin: ORIGIN },
    registration: { scope: `${ORIGIN}/` },
    caches: { open: async () => cache, keys: async () => [], match: async (req) => cache.match(req) },
    fetch: jest.fn(network),
    URL,
    AbortController,
    Response: class { constructor(body, init) { this.body = body; this.status = init.status; } },
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (id) => clearTimeout(id),
    console,
    addEventListener: (type, fn) => listeners.set(type, fn)
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/service-worker.js'), 'utf8'), sandbox);

  const open = (url, mode) => {
    const result = { done: false };
    listeners.get('fetch')({
      request: { method: 'GET', url, mode, headers: { get: () => '' } },
      respondWith: (promise) => { promise.then((res) => { result.done = true; result.res = res; }); }
    });
    return result;
  };
  return { open, store, fetch: sandbox.fetch };
}

const stalled = (req, opts) => new Promise((_, reject) => {
  opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
});
const answersAfter = (ms, res) => (req, opts) => new Promise((resolve, reject) => {
  setTimeout(() => resolve(res), ms);
  opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
});

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('a stalled page request uses the saved page after one second', async () => {
  const worker = loadWorker({ saved: { [SHELL]: reply('saved page') }, network: stalled });
  const result = worker.open(`${ORIGIN}/`, 'navigate');
  await jest.advanceTimersByTimeAsync(900);
  expect(result.done).toBe(false);
  await jest.advanceTimersByTimeAsync(100);
  expect(result.res?.name).toBe('saved page');
});

test('a page that arrives within the second is the newest one and replaces the saved page', async () => {
  const worker = loadWorker({ saved: { [SHELL]: reply('saved page') }, network: answersAfter(800, reply('new page')) });
  const result = worker.open(`${ORIGIN}/`, 'navigate');
  await jest.advanceTimersByTimeAsync(800);
  expect(result.res?.name).toBe('new page');
  expect(worker.store.get(SHELL).name).toBe('new page');
});

test('an expired login still reaches the login redirect', async () => {
  const login = reply('login', { ok: false, status: 0, type: 'opaqueredirect' });
  const worker = loadWorker({ saved: { [SHELL]: reply('saved page') }, network: answersAfter(200, login) });
  const result = worker.open(`${ORIGIN}/`, 'navigate');
  await jest.advanceTimersByTimeAsync(200);
  expect(result.res?.name).toBe('login');
});

test('without a saved page a slow connection keeps the longer wait', async () => {
  const worker = loadWorker({ network: answersAfter(2000, reply('new page')) });
  const result = worker.open(`${ORIGIN}/`, 'navigate');
  await jest.advanceTimersByTimeAsync(2000);
  expect(result.res?.name).toBe('new page');
});

test('the saved archive reader is used without asking the server', async () => {
  const worker = loadWorker({ saved: { [JSZIP]: reply('saved jszip') }, network: stalled });
  const result = worker.open(JSZIP);
  await jest.advanceTimersByTimeAsync(0);
  expect(result.res?.name).toBe('saved jszip');
  expect(worker.fetch).not.toHaveBeenCalled();
});

test('the archive reader is downloaded and saved when missing', async () => {
  const script = reply('new jszip', { headers: { get: () => 'text/javascript' } });
  const worker = loadWorker({ network: answersAfter(50, script) });
  const result = worker.open(JSZIP);
  await jest.advanceTimersByTimeAsync(50);
  expect(result.res?.name).toBe('new jszip');
  expect(worker.store.get(JSZIP).name).toBe('new jszip');
});
