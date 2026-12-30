jest.mock('../server/services/gemini-metadata', () => ({ synthesizeMetadataWithGemini: jest.fn() }));
jest.mock('../server/services/gemini-tag/resolver', () => ({
  loadGeminiConfig: jest.fn(),
  checkAndIncrementQuota: jest.fn()
}));
jest.mock('../server/services/metadata', () => ({ getComicInfoFromArchive: jest.fn().mockResolvedValue({}) }));
jest.mock('../server/db', () => ({ dbAll: jest.fn().mockResolvedValue([]) }));

const { synthesizeMetadataWithGemini } = require('../server/services/gemini-metadata');
const { loadGeminiConfig, checkAndIncrementQuota } = require('../server/services/gemini-tag/resolver');
const { describeMatch, chooseSources, publicMatches } = require('../server/services/tagger/source-choice');

const RECORDS = [
  { series: 'Mock Series', number: '4', writer: 'Ann Example', publisher: 'Mock House', source_url: 'https://www.one.example/4', cover_image_url: 'https://img.example/1.jpg' },
  { series: 'Mock Series', number: '4', penciller: 'Bo Sample', genre: 'Crime', publish_date: '2019-04-02', source_url: 'https://two.example/4', cover_image_url: 'http://img.example/2.jpg' }
];

function makePending(extra = {}) {
  const metadata = { series: 'Mock Series', number: '4', writer: 'Ann Example', penciller: 'Bo Sample', ...extra };
  return {
    filePath: '/comics/mock-comic.cbz',
    fileName: 'mock-comic.cbz',
    matches: [{ choice: '1', ...describeMatch({ metadata, score: 85, source: 'one', source_records: RECORDS }) }]
  };
}

describe('Choosing which sources match a comic', () => {
  let pending;
  const choose = (used, choice = '1') => chooseSources({ choice, used, getPending: () => pending });

  beforeEach(() => {
    jest.clearAllMocks();
    pending = makePending();
    loadGeminiConfig.mockResolvedValue({ enabled: false });
    checkAndIncrementQuota.mockResolvedValue({ allowed: true });
  });

  test('a match lists each source with its own cover, details and page, all ticked', () => {
    expect(pending.matches[0].sources).toEqual([
      { name: 'one.example', url: 'https://www.one.example/4', cover: 'https://img.example/1.jpg', used: true,
        details: { Series: 'Mock Series', Issue: '4', Publisher: 'Mock House', Writer: 'Ann Example' } },
      { name: 'two.example', url: 'https://two.example/4', cover: 'https://img.example/2.jpg', used: true,
        details: { Series: 'Mock Series', Issue: '4', Date: '2019-04-02', Artist: 'Bo Sample', Genre: 'Crime' } }
    ]);
  });

  test('raw source records are not sent to the browser', () => {
    const [match] = publicMatches(pending.matches);
    expect(match.records).toBeUndefined();
    expect(match.sources).toHaveLength(2);
  });

  test('only the ticked source is used by the standard rules', async () => {
    await choose([1]);
    const [match] = pending.matches;
    expect(match.fullMetadata.writer).toBe('');
    expect(match.fullMetadata.penciller).toBe('Bo Sample');
    expect(match.fullMetadata.year).toBe('2019');
    expect(match.sources.map((s) => s.used)).toEqual([false, true]);
    expect(match.coverUrl).toBe('https://img.example/2.jpg');
    expect(synthesizeMetadataWithGemini).not.toHaveBeenCalled();
  });

  test('ticking both again brings both back', async () => {
    await choose([0]);
    expect(pending.matches[0].fullMetadata.penciller).toBe('');
    await choose([0, 1]);
    expect(pending.matches[0].fullMetadata).toMatchObject({ writer: 'Ann Example', penciller: 'Bo Sample', genre: 'Crime' });
  });

  test('Gemini combines only the ticked sources when it is on', async () => {
    loadGeminiConfig.mockResolvedValue({ enabled: true, termsAccepted: true, apiKey: 'mock-api-key-test-001', dailyCap: 5 });
    synthesizeMetadataWithGemini.mockResolvedValue({ series: 'Mock Series', number: '4', genre: 'Mystery' });
    await choose([1]);
    expect(synthesizeMetadataWithGemini.mock.calls[0][0].allCandidates).toHaveLength(1);
    expect(pending.matches[0].fullMetadata.genre).toBe('Mystery');
  });

  test.each([
    ['fails', () => synthesizeMetadataWithGemini.mockRejectedValue(new Error('mock failure'))],
    ['is over its limit', () => checkAndIncrementQuota.mockResolvedValue({ allowed: false })]
  ])('the standard rules are used when Gemini %s', async (_name, arrange) => {
    loadGeminiConfig.mockResolvedValue({ enabled: true, termsAccepted: true, apiKey: 'mock-api-key-test-001', dailyCap: 5 });
    arrange();
    await choose([1]);
    expect(pending.matches[0].fullMetadata.genre).toBe('Crime');
  });

  test('a story arc confirmed earlier is kept', async () => {
    pending = makePending({ story_arc: 'Mock Arc', story_arc_number: '2', continuity_gemini_verified: true });
    await choose([1]);
    expect(pending.matches[0].fullMetadata).toMatchObject({ story_arc: 'Mock Arc', story_arc_number: '2', continuity_gemini_verified: true });
  });

  test.each([[[]], [[7]], [['0']], ['0'], [null]])('refuses a bad choice %j', async (used) => {
    await expect(choose(used)).rejects.toThrow('at least one source');
  });

  test('refuses an unknown match, or no waiting comic', async () => {
    await expect(choose([0], '9')).rejects.toThrow();
    pending = null;
    await expect(choose([0])).rejects.toThrow();
  });

  test('does not change a comic that stopped waiting while combining', async () => {
    const first = pending;
    let calls = 0;
    await expect(chooseSources({ choice: '1', used: [1], getPending: () => (calls++ ? makePending() : first) })).rejects.toThrow('no longer waiting');
    expect(first.matches[0].fullMetadata.writer).toBe('Ann Example');
  });
});
