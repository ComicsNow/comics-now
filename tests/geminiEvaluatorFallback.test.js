const { matchCoverToCandidates } = require('../server/services/gemini-cover');
const { synthesizeMetadataWithGemini } = require('../server/services/gemini-metadata');
const { evaluateWithGemini } = require('../server/services/gemini-tag/evaluator');

jest.mock('../server/services/gemini-cover', () => ({
  matchCoverToCandidates: jest.fn()
}));

jest.mock('../server/services/gemini-metadata', () => ({
  synthesizeMetadataWithGemini: jest.fn()
}));

jest.mock('../server/services/metadata', () => ({
  getComicInfoFromArchive: jest.fn().mockResolvedValue({})
}));

jest.mock('../server/services/gemini-tag/resolver', () => ({
  resolveLocalCover: jest.fn().mockResolvedValue('/tmp/mock-cover.jpg'),
  recordDecision: jest.fn(),
  checkAndIncrementQuota: jest.fn().mockResolvedValue({ allowed: true })
}));

describe('Gemini evaluator fallback', () => {
  const config = { apiKey: 'mock-api-key-test-001', model: 'gemini-test', dailyCap: 100 };

  function pythonReviewResult() {
    return {
      status: 'review',
      candidates: [{
        score: 61,
        source: 'mock',
        metadata: { title: 'Mock Series #1', series: 'Mock Series', number: '1' }
      }]
    };
  }

  test('preserves the tagger result when Gemini is temporarily unavailable', async () => {
    matchCoverToCandidates.mockResolvedValue({
      bestIndex: -1,
      confidence: 0,
      reason: 'Gemini API HTTP 503: high demand',
      unavailable: true
    });

    const res = await evaluateWithGemini(
      { db: null },
      jest.fn(),
      jest.fn(),
      pythonReviewResult(),
      { path: '/tmp/mock-comic.cbr' },
      config,
      null,
      null
    );

    expect(res.status).toBe('review');
    expect(res.candidates).toHaveLength(1);
    expect(res.reason).toBeUndefined();
  });

  test('still rejects candidates when Gemini explicitly finds no visual match', async () => {
    matchCoverToCandidates.mockResolvedValue({
      bestIndex: -1,
      confidence: 0,
      reason: 'None of the covers match.'
    });

    const res = await evaluateWithGemini(
      { db: null },
      jest.fn(),
      jest.fn(),
      pythonReviewResult(),
      { path: '/tmp/mock-comic.cbr' },
      config,
      null,
      null
    );

    expect(res.status).toBe('skipped');
    expect(res.reason).toContain('All candidates rejected by Gemini Vision');
  });

  test('passes minimal thinkingLevel to cover matching while preserving user thinkingLevel for metadata synthesis', async () => {
    matchCoverToCandidates.mockResolvedValue({
      bestIndex: 0,
      confidence: 0.95,
      reason: 'Exact cover match.'
    });
    synthesizeMetadataWithGemini.mockResolvedValue({
      Series: 'Mock Series',
      Number: '1',
      Publisher: 'Mock Publisher'
    });

    await evaluateWithGemini(
      { db: null },
      jest.fn().mockResolvedValue({ ok: true }),
      jest.fn(),
      pythonReviewResult(),
      { path: '/tmp/mock-comic.cbr' },
      { ...config, thinkingLevel: 'medium' },
      null,
      null
    );

    expect(matchCoverToCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ thinkingLevel: 'minimal' })
    );
    expect(synthesizeMetadataWithGemini).toHaveBeenCalledWith(
      expect.objectContaining({ thinkingLevel: 'medium' })
    );
  });

  test('restores user upper_threshold and applies tag via Python pHash fallback when all Gemini models fail', async () => {
    matchCoverToCandidates.mockResolvedValue({
      bestIndex: -1,
      confidence: 0,
      reason: 'Gemini API HTTP 503: overloaded',
      unavailable: true
    });

    const originalFetch = jest.fn().mockResolvedValue({ ok: true });
    const pythonRes = {
      status: 'review',
      confidence: 92,
      reason: 'Needs Confirmation (Confidence: 92.0% is below Auto-Accept limit of 101%)',
      metadata: { title: 'Mock Series #1', series: 'Mock Series', number: '1' },
      source: 'comicvine',
      candidates: [{
        score: 92,
        source: 'comicvine',
        metadata: { title: 'Mock Series #1', series: 'Mock Series', number: '1' }
      }]
    };

    const res = await evaluateWithGemini(
      { db: null },
      originalFetch,
      jest.fn(),
      pythonRes,
      { path: '/tmp/mock-comic.cbr', upper_threshold: 0.85, metadata_storage: 'sidecar' },
      config,
      null,
      null
    );

    expect(res.status).toBe('tagged');
    expect(originalFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/apply-tag'),
      expect.objectContaining({ method: 'POST' })
    );
    expect(res.reason).not.toContain('101%');
  });

  test('replaces 101% threshold message with user upper_threshold when pHash score is below threshold', async () => {
    matchCoverToCandidates.mockResolvedValue({
      bestIndex: -1,
      confidence: 0,
      reason: 'Gemini API HTTP 429: rate limited',
      unavailable: true
    });

    const pythonRes = {
      status: 'review',
      confidence: 81,
      reason: 'Needs Confirmation (Confidence: 81.0% is below Auto-Accept limit of 101%)',
      metadata: { title: 'Mock Series #1' },
      candidates: [{ score: 81, source: 'comicvine', metadata: { title: 'Mock Series #1' } }]
    };

    const res = await evaluateWithGemini(
      { db: null },
      jest.fn(),
      jest.fn(),
      pythonRes,
      { path: '/tmp/mock-comic.cbr', upper_threshold: 0.85 },
      config,
      null,
      null
    );

    expect(res.status).toBe('review');
    expect(res.reason).toContain('85%');
    expect(res.reason).not.toContain('101%');
  });

  test('logs fallback model when matchCoverToCandidates reports fallbackFrom', async () => {
    matchCoverToCandidates.mockResolvedValue({
      bestIndex: 0,
      confidence: 0.95,
      reason: 'Match',
      modelUsed: 'gemini-3.1-flash-lite',
      fallbackFrom: 'gemini-retired'
    });
    synthesizeMetadataWithGemini.mockResolvedValue({
      Series: 'Mock Series',
      Number: '1',
      Publisher: 'Mock Publisher'
    });
    const logger = jest.fn();

    await evaluateWithGemini(
      { db: null },
      jest.fn().mockResolvedValue({ ok: true }),
      logger,
      pythonReviewResult(),
      { path: '/tmp/mock-comic.cbr' },
      config,
      null,
      null
    );

    expect(logger).toHaveBeenCalledWith(
      'INFO',
      'TAGGER_HOOK',
      expect.stringContaining('gemini-3.1-flash-lite')
    );
  });
});
