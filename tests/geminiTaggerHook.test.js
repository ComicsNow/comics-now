const { installTaggerHook, configureGeminiTagger, taggerFetch } = require('../server/services/gemini-tagger');

describe('Tagger Hook', () => {
  let originalFetch;
  let mockDb;
  let ctx;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    mockDb = {
      dbGet: jest.fn().mockResolvedValue({ value: '0' }),
      dbRun: jest.fn().mockResolvedValue({ changes: 1 })
    };
    ctx = {
      db: mockDb,
      paths: {
        CONFIG_FILE: '/tmp/test-config.json',
        THUMBNAILS_DIRECTORY: '/tmp/thumbnails'
      },
      log: jest.fn()
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test('passes through requests unrelated to tagger sidecar', async () => {
    const mockResponse = new Response(JSON.stringify({ ok: true }), { status: 200 });
    globalThis.fetch = jest.fn().mockResolvedValue(mockResponse);

    installTaggerHook(ctx);

    const res = await globalThis.fetch('http://example.com/api/other', { method: 'GET' });
    expect(res).toBe(mockResponse);
  });

  test('passes through tagger requests when terms have not been accepted', async () => {
    const fs = require('fs');
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify({
      geminiApiKey: 'test-key',
      geminiCoverMatchEnabled: true,
      geminiTermsAccepted: false
    }));

    const mockResponse = new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    const originalFetchMock = jest.fn().mockResolvedValue(mockResponse);
    globalThis.fetch = originalFetchMock;

    installTaggerHook(ctx);

    const res = await globalThis.fetch('http://127.0.0.1:5000/api/tag-file-stream', {
      method: 'POST',
      body: JSON.stringify({ path: '/tmp/test.cbz' })
    });

    expect(res).toBe(mockResponse);
    expect(originalFetchMock).toHaveBeenCalledWith('http://127.0.0.1:5000/api/tag-file-stream', {
      method: 'POST',
      body: JSON.stringify({ path: '/tmp/test.cbz' })
    });

    fs.existsSync.mockRestore();
    fs.readFileSync.mockRestore();
  });

  test('passes through tagger requests unaltered when geminiCoverMatchEnabled is false in SQLite settings even if config.json has true', async () => {
    const fs = require('fs');
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify({
      geminiApiKey: 'test-key',
      geminiCoverMatchEnabled: true,
      geminiTermsAccepted: true
    }));

    mockDb.dbGet.mockImplementation(async (sql) => {
      if (sql.includes("key = 'geminiCoverMatchEnabled'")) {
        return { value: 'false' };
      }
      if (sql.includes("key = 'geminiTermsAccepted'")) {
        return { value: 'true' };
      }
      return { value: '0' };
    });

    const mockResponse = new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    const originalFetchMock = jest.fn().mockResolvedValue(mockResponse);
    globalThis.fetch = originalFetchMock;

    installTaggerHook(ctx);

    const reqInit = {
      method: 'POST',
      body: JSON.stringify({ path: '/tmp/test.cbz', upper_threshold: 0.90, lower_threshold: 0.80 })
    };
    const res = await globalThis.fetch('http://127.0.0.1:5000/api/tag-file-stream', reqInit);

    expect(res).toBe(mockResponse);
    // Must NOT rewrite upper_threshold to 1.01 when Gemini is disabled
    expect(originalFetchMock).toHaveBeenCalledWith('http://127.0.0.1:5000/api/tag-file-stream', reqInit);

    fs.existsSync.mockRestore();
    fs.readFileSync.mockRestore();
  });

  test('passes through tagger requests unaltered when ctx.config.geminiCoverMatchEnabled is false', async () => {
    const fs = require('fs');
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify({
      geminiApiKey: 'test-key',
      geminiCoverMatchEnabled: true,
      geminiTermsAccepted: true
    }));

    ctx.config = {
      geminiApiKey: 'test-key',
      geminiCoverMatchEnabled: false,
      geminiTermsAccepted: true
    };
    mockDb.dbGet.mockResolvedValue(null);

    const mockResponse = new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    const originalFetchMock = jest.fn().mockResolvedValue(mockResponse);
    globalThis.fetch = originalFetchMock;

    installTaggerHook(ctx);

    const reqInit = {
      method: 'POST',
      body: JSON.stringify({ path: '/tmp/test.cbz', upper_threshold: 0.90, lower_threshold: 0.80 })
    };
    const res = await globalThis.fetch('http://127.0.0.1:5000/api/tag-file', reqInit);

    expect(res).toBe(mockResponse);
    expect(originalFetchMock).toHaveBeenCalledWith('http://127.0.0.1:5000/api/tag-file', reqInit);

    fs.existsSync.mockRestore();
    fs.readFileSync.mockRestore();
  });

  test('preserves caller lower_threshold instead of overriding to 0.30 when Gemini is enabled', async () => {
    const fs = require('fs');
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify({
      geminiApiKey: 'test-key',
      geminiCoverMatchEnabled: true,
      geminiTermsAccepted: true
    }));

    ctx.config = {
      geminiApiKey: 'test-key',
      geminiCoverMatchEnabled: true,
      geminiTermsAccepted: true
    };
    mockDb.dbGet.mockImplementation(async (sql) => {
      if (sql.includes("key = 'geminiCoverMatchEnabled'")) return { value: 'true' };
      if (sql.includes("key = 'geminiTermsAccepted'")) return { value: 'true' };
      return { value: '0' };
    });

    const mockResponse = new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    const originalFetchMock = jest.fn().mockResolvedValue(mockResponse);
    globalThis.fetch = originalFetchMock;

    installTaggerHook(ctx);

    const reqInit = {
      method: 'POST',
      body: JSON.stringify({ path: '/tmp/test.cbz', upper_threshold: 0.90, lower_threshold: 0.80 })
    };
    await globalThis.fetch('http://127.0.0.1:5000/api/tag-file', reqInit);

    expect(originalFetchMock).toHaveBeenCalledTimes(1);
    const forwardedBody = JSON.parse(originalFetchMock.mock.calls[0][1].body);
    expect(forwardedBody.lower_threshold).toBe(0.80);
    expect(forwardedBody.upper_threshold).toBe(1.01);

    fs.existsSync.mockRestore();
    fs.readFileSync.mockRestore();
  });

  test('configureGeminiTagger and taggerFetch intercept tag-file without mutating globalThis.fetch', async () => {
    const fs = require('fs');
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify({
      geminiApiKey: 'test-key',
      geminiCoverMatchEnabled: true,
      geminiTermsAccepted: true
    }));

    mockDb.dbGet.mockImplementation(async (sql) => {
      if (sql.includes("key = 'geminiCoverMatchEnabled'")) return { value: 'true' };
      if (sql.includes("key = 'geminiTermsAccepted'")) return { value: 'true' };
      return { value: '0' };
    });

    const mockResponse = new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    const baseFetchMock = jest.fn().mockResolvedValue(mockResponse);
    globalThis.fetch = baseFetchMock;

    ctx.config = {};
    configureGeminiTagger(ctx);

    // globalThis.fetch must remain untouched
    expect(globalThis.fetch).toBe(baseFetchMock);
    expect(globalThis.fetch._isGeminiTaggerHook).toBeUndefined();

    await taggerFetch('http://127.0.0.1:5000/api/tag-file', {
      method: 'POST',
      body: JSON.stringify({ path: '/tmp/test.cbz', upper_threshold: 0.90, lower_threshold: 0.80 })
    });

    expect(baseFetchMock).toHaveBeenCalledTimes(1);
    const forwardedBody = JSON.parse(baseFetchMock.mock.calls[0][1].body);
    expect(forwardedBody.upper_threshold).toBe(1.01);

    configureGeminiTagger(null);
    fs.existsSync.mockRestore();
    fs.readFileSync.mockRestore();
  });

  test('resolves geminiModel from SQLite settings per request', async () => {
    const fs = require('fs');
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify({
      geminiApiKey: 'mock-api-key-test-001',
      geminiCoverMatchEnabled: true,
      geminiTermsAccepted: true,
      geminiModel: 'gemini-old-config-model'
    }));

    mockDb.dbGet.mockImplementation(async (sql) => {
      if (sql.includes("key = 'geminiCoverMatchEnabled'")) return { value: 'true' };
      if (sql.includes("key = 'geminiTermsAccepted'")) return { value: 'true' };
      if (sql.includes("key = 'geminiModel'")) return { value: JSON.stringify('gemini-ui-selected-model') };
      return { value: '0' };
    });

    const mockResponse = new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    const baseFetchMock = jest.fn().mockResolvedValue(mockResponse);
    globalThis.fetch = baseFetchMock;

    ctx.config = {};
    configureGeminiTagger(ctx);

    await taggerFetch('http://127.0.0.1:5000/api/tag-file', {
      method: 'POST',
      body: JSON.stringify({ path: '/tmp/test.cbz', upper_threshold: 0.90, lower_threshold: 0.80 })
    });

    expect(ctx.config.geminiModel).toBe('gemini-ui-selected-model');

    configureGeminiTagger(null);
    fs.existsSync.mockRestore();
    fs.readFileSync.mockRestore();
  });
});
