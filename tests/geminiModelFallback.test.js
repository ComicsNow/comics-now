const fs = require('fs');
const {
  getAvailableFlashModels,
  clearModelCache,
  isRetryableModelStatus
} = require('../server/services/gemini-models');
const { matchCoverToCandidates, resetThrottle } = require('../server/services/gemini-cover');

describe('Gemini 3-tier model fallback', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearModelCache();
    resetThrottle();
    jest.spyOn(fs.promises, 'readFile').mockResolvedValue(Buffer.from('fake-jpeg-data'));
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('isRetryableModelStatus flags 400, 404, 429, and 503 only', () => {
    expect(isRetryableModelStatus(400)).toBe(true);
    expect(isRetryableModelStatus(404)).toBe(true);
    expect(isRetryableModelStatus(429)).toBe(true);
    expect(isRetryableModelStatus(503)).toBe(true);
    expect(isRetryableModelStatus(401)).toBe(false);
    expect(isRetryableModelStatus(403)).toBe(false);
  });

  test('getAvailableFlashModels queries v1beta/models, prioritizes flash-lite, excludes nano/tts, and caches', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        models: [
          { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-nano', displayName: 'Gemini Nano', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash-tts', displayName: 'Gemini 2.5 Flash TTS', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.1-flash-lite', displayName: 'Gemini 3.1 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] }
        ]
      })
    });

    const first = await getAvailableFlashModels('mock-api-key-test-001');
    const second = await getAvailableFlashModels('mock-api-key-test-001');

    expect(first).toEqual(['gemini-3.1-flash-lite', 'gemini-2.5-flash']);
    expect(second).toEqual(first);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test.each([404, 400, 429, 503])(
    'matchCoverToCandidates falls back to next available v1beta/models entry on HTTP %i',
    async (statusCode) => {
      const logMessages = [];
      const logger = (_lvl, _tag, msg) => logMessages.push(msg);

      global.fetch = jest.fn().mockImplementation((url) => {
        if (url.includes('/v1beta/models?')) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              models: [
                { name: 'models/gemini-retired-model', displayName: 'Retired', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/gemini-3.1-flash-lite', displayName: 'Gemini 3.1 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] }
              ]
            })
          });
        }
        if (url.includes('models/gemini-retired-model:generateContent')) {
          return Promise.resolve({
            ok: false,
            status: statusCode,
            text: async () => `HTTP ${statusCode} error`
          });
        }
        if (url.includes('models/gemini-3.1-flash-lite:generateContent')) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              candidates: [{
                content: {
                  parts: [{
                    text: JSON.stringify({ bestIndex: 0, confidence: 0.93, reason: 'Fallback model matched.' })
                  }]
                }
              }]
            })
          });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      const result = await matchCoverToCandidates({
        localCoverPath: '/tmp/mock-cover.jpg',
        candidates: [{ title: 'Test #1' }],
        apiKey: 'mock-api-key-test-001',
        model: 'gemini-retired-model',
        throttleMs: 0,
        logger
      });

      expect(result.bestIndex).toBe(0);
      expect(result.confidence).toBe(0.93);
      expect(result.modelUsed).toBe('gemini-3.1-flash-lite');
      expect(result.fallbackFrom).toBe('gemini-retired-model');
      expect(logMessages.some((m) => m.includes('gemini-3.1-flash-lite'))).toBe(true);
    }
  );

  test('matchCoverToCandidates returns unavailable=true when all live Gemini models fail', async () => {
    global.fetch = jest.fn().mockImplementation((url) => {
      if (url.includes('/v1beta/models?')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            models: [
              { name: 'models/gemini-3.1-flash-lite', displayName: 'Gemini 3.1 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] }
            ]
          })
        });
      }
      return Promise.resolve({
        ok: false,
        status: 503,
        text: async () => 'Service overloaded'
      });
    });

    const result = await matchCoverToCandidates({
      localCoverPath: '/tmp/mock-cover.jpg',
      candidates: [{ title: 'Test #1' }],
      apiKey: 'mock-api-key-test-001',
      model: 'gemini-3.5-flash-lite',
      throttleMs: 0
    });

    expect(result.bestIndex).toBe(-1);
    expect(result.unavailable).toBe(true);
    expect(result.reason).toContain('503');
  });
});
