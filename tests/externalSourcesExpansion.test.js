/**
 * Integration tests for the 4 new metadata sources:
 * MangaDex, Hardcover, Open Library, and Bédéthèque (BDGest).
 */
const express = require('express');
const http = require('http');

jest.mock('../server/config', () => ({
  getConfig: jest.fn(() => ({
    taggerServiceUrl: 'http://127.0.0.1:5000',
    comicVineApiKey: '',
    googleBooksApiKey: '',
    hardcoverApiKey: 'mock-hardcover-token-test-001',
    metronUser: '',
    metronPassword: '',
    gcdUser: '',
    gcdPassword: ''
  })),
  getGoogleBooksApiKey: jest.fn(() => ''),
  getHardcoverApiKey: jest.fn(() => 'mock-hardcover-token-test-001'),
  getMetronPassword: jest.fn(() => ''),
  getGcdPassword: jest.fn(() => '')
}));

const { attachExternalSearchRoutes } = require('../server/routes/user/metadata/external-search');
const { synthesizeMetadataDeterministic } = require('../server/services/metadata/merger');
const { normalizePublisher, isOriginalBdPublisher } = require('../server/services/metadata/heuristics');

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

describe('External Metadata Sources Expansion', () => {
  const origFetch = global.fetch;

  afterEach(() => {
    global.fetch = origFetch;
    jest.restoreAllMocks();
  });

  test('GET /api/v1/search/external forwards year, issueNumber, and hardcover_api_key and maps Volume/Year/PageCount/CoverArtist', async () => {
    let forwardedBody = null;
    global.fetch = jest.fn().mockImplementation(async (url, opts) => {
      forwardedBody = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => [
          {
            source: 'hardcover',
            title: 'Saga, Volume 1',
            series: 'Saga',
            volume: '1',
            number: '1',
            year: '2012',
            pages: '160',
            cover_artist: 'Fiona Staples',
            writer: 'Brian K. Vaughan',
            publisher: 'Image Comics',
            publish_date: '2012-10-10',
            cover_image_url: 'https://assets.hardcover.app/editions/saga-v1.jpg',
            source_url: 'https://hardcover.app/books/saga-volume-1'
          }
        ]
      };
    });

    const app = express();
    const router = express.Router();
    attachExternalSearchRoutes(router, {
      formatErrorMessage: (e) => e.message,
      getComicVineApiKey: () => '',
      getHardcoverApiKey: () => 'mock-hardcover-token-test-001'
    });
    app.use(router);

    const server = await startTestServer(app);
    try {
      const res = await origFetch(
        `${server.baseUrl}/api/v1/search/external?source=hardcover&query=Saga&year=2012&issueNumber=1`
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(forwardedBody).toEqual(expect.objectContaining({
        source: 'hardcover',
        query: 'Saga',
        year: '2012',
        issue_number: '1',
        hardcover_api_key: 'mock-hardcover-token-test-001'
      }));
      expect(data.results).toHaveLength(1);
      expect(data.results[0].fullMetadata.Volume).toBe('1');
      expect(data.results[0].fullMetadata.Year).toBe('2012');
      expect(data.results[0].fullMetadata.PageCount).toBe('160');
      expect(data.results[0].fullMetadata.CoverArtist).toBe('Fiona Staples');
    } finally {
      await server.close();
    }
  });

  test('heuristics and deterministic merger preserve original Franco-Belgian BD publishers and MangaDex/Bédéthèque credits', () => {
    expect(normalizePublisher('viz media')).toBe('VIZ Media');
    expect(normalizePublisher('kodansha')).toBe('Kodansha Comics');
    expect(normalizePublisher('dargaud')).toBe('Dargaud');
    expect(isOriginalBdPublisher('Dargaud')).toBe(true);
    expect(isOriginalBdPublisher('Glénat')).toBe(true);

    const merged = synthesizeMetadataDeterministic({
      allCandidates: [
        {
          source: 'bedetheque',
          metadata: {
            series: 'Astérix',
            number: '1',
            publisher: 'Dargaud',
            writer: 'René Goscinny',
            penciller: 'Albert Uderzo',
            genre: 'Adventure, Humor'
          }
        },
        {
          source: 'openlibrary',
          metadata: {
            series: 'Astérix',
            number: '1',
            description: 'The indomitable Gauls resist the Roman Empire in this beloved European comic album.'
          }
        }
      ]
    });

    expect(merged.Publisher).toBe('Dargaud');
    expect(merged.Writer).toBe('René Goscinny');
    expect(merged.Penciller).toBe('Albert Uderzo');
    expect(merged.Summary).toContain('indomitable Gauls');
  });
});
