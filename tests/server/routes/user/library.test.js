const fs = require('fs');
const os = require('os');
const path = require('path');
const attachLibraryRoutes = require('../../../../server/routes/user/library');

describe('server/routes/user/library routes and access control', () => {
  let router;
  let routes;
  let mockDeps;
  let mockDbAll;
  let mockDbGet;
  let mockBuildLibrary;
  let mockGetComicsDirectories;
  let mockCheckComicAccess;
  let mockReq;
  let mockRes;

  beforeEach(() => {
    routes = {};
    router = {
      get: jest.fn((path, ...middlewares) => {
        routes[`GET ${path}`] = middlewares[middlewares.length - 1];
      })
    };

    mockDbAll = jest.fn().mockResolvedValue([]);
    mockDbGet = jest.fn().mockResolvedValue({ role: 'user' });
    mockBuildLibrary = jest.fn().mockResolvedValue({ publishers: [] });
    mockGetComicsDirectories = jest.fn().mockReturnValue(['/media/comics']);
    mockCheckComicAccess = jest.fn().mockResolvedValue(true);

    mockDeps = {
      log: jest.fn(),
      getAllowedFormats: jest.fn(() => 'cbz'),
      dbGet: mockDbGet,
      dbAll: mockDbAll,
      formatErrorMessage: (e, req, fallback) => fallback,
      buildLibrary: mockBuildLibrary,
      getComicsDirectories: mockGetComicsDirectories,
      getLibraryIdFromPath: jest.fn(p => 'Library'),
      resolvePath: jest.fn(p => p),
      generateVirtualMetadata: jest.fn((p, r) => ({ Publisher: 'DC', Series: 'Nightward' })),
      checkComicAccess: mockCheckComicAccess,
      getReadingPrefMaps: jest.fn().mockResolvedValue({}),
      resolveReadingModes: jest.fn().mockReturnValue({ mangaMode: false, continuousMode: false }),
      validateSearchQuery: jest.fn(q => ({ valid: true, sanitized: q })),
      requireAuth: (req, res, next) => next()
    };

    mockReq = {
      query: {},
      params: {},
      user: { userId: 'test-user', role: 'user' }
    };

    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };

    attachLibraryRoutes(router, mockDeps);
  });

  describe('GET /api/v1/comics', () => {
    it('returns built library for user', async () => {
      mockBuildLibrary.mockResolvedValueOnce({ publishers: [{ name: 'DC' }] });
      await routes['GET /api/v1/comics'](mockReq, mockRes);
      expect(mockRes.json).toHaveBeenCalledWith({ publishers: [{ name: 'DC' }] });
      expect(mockBuildLibrary).toHaveBeenCalledWith('test-user');
    });

    it('handles errors gracefully by returning empty object', async () => {
      mockBuildLibrary.mockRejectedValueOnce(new Error('DB failure'));
      await routes['GET /api/v1/comics'](mockReq, mockRes);
      expect(mockRes.json).toHaveBeenCalledWith({});
      expect(mockDeps.log).toHaveBeenCalledWith('ERROR', 'LIST', expect.stringContaining('Failed to list library'));
    });
  });

  describe('GET /api/v1/search', () => {
    it('rejects invalid search queries with 400', async () => {
      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: false, error: 'Bad query' });
      mockReq.query = { query: 'bad***' };
      await routes['GET /api/v1/search'](mockReq, mockRes);
      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith({ message: 'Bad query' });
    });

    it('returns empty list if search query is empty', async () => {
      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: true, sanitized: '' });
      mockReq.query = { query: '' };
      await routes['GET /api/v1/search'](mockReq, mockRes);
      expect(mockRes.json).toHaveBeenCalledWith([]);
    });

    it('filters search results through access control', async () => {
      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: true, sanitized: 'nightward' });
      mockReq.query = { query: 'nightward' };
      mockDbAll
        .mockResolvedValueOnce([   // comics search results
          { id: '1', name: 'Nightward 01.cbz', path: '/media/comics/DC/Nightward/01.cbz', publisher: 'DC', series: 'Nightward' },
          { id: '2', name: 'Secret 01.cbz', path: '/media/comics/Secret/01.cbz', publisher: 'Secret', series: 'Secret' }
        ])
        .mockResolvedValueOnce([]); // user access list

      mockCheckComicAccess
        .mockResolvedValueOnce(true)   // id: 1 has access
        .mockResolvedValueOnce(false);  // id: 2 no access

      await routes['GET /api/v1/search'](mockReq, mockRes);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ id: '1', name: 'Nightward 01.cbz' })
        ])
      );
      const results = mockRes.json.mock.calls[0][0];
      expect(results.length).toBe(1);
    });

    it('filters search results by specific field (title, series, publisher, character)', async () => {
      const sampleRows = [
        {
          id: '1',
          name: 'Nightward 001.cbz',
          path: '/media/comics/DC/Nightward/01.cbz',
          publisher: 'DC Comics',
          series: 'Nightward',
          metadata: JSON.stringify({ Title: 'The Council of Crows', Series: 'Nightward', Publisher: 'DC Comics', Characters: 'Barnaby Wells, Nightwing', Summary: 'A Mockford story.' })
        },
        {
          id: '2',
          name: 'Jackpot 001.cbz',
          path: '/media/comics/Indie/Jackpot/01.cbz',
          publisher: 'Image',
          series: 'Jackpot',
          metadata: JSON.stringify({ Title: 'Lucky Strike', Series: 'Jackpot', Publisher: 'Image', Characters: 'Jackpot', Summary: 'Reads like Nightward meets Ocean Eleven.' })
        },
        {
          id: '3',
          name: 'Inspector Comics 1000.cbz',
          path: '/media/comics/DC/Detective/1000.cbz',
          publisher: 'DC Comics',
          series: 'Inspector Comics',
          metadata: JSON.stringify({ Title: 'Medieval', Series: 'Inspector Comics', Publisher: 'DC Comics', Characters: 'Nightward, Prankster', Summary: 'Anniversary issue.' })
        }
      ];

      // 1) field = 'character' with query 'nightward' -> only Inspector Comics 1000 (where Characters has Nightward)
      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: true, sanitized: 'nightward' });
      mockReq.query = { query: 'nightward', field: 'character' };
      mockDbAll.mockResolvedValueOnce(sampleRows).mockResolvedValueOnce([]);
      await routes['GET /api/v1/search'](mockReq, mockRes);
      let results = mockRes.json.mock.calls[mockRes.json.mock.calls.length - 1][0];
      expect(results.map(r => r.id)).toEqual(['3']);

      // 2) field = 'series' with query 'nightward' -> only Nightward 001
      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: true, sanitized: 'nightward' });
      mockReq.query = { query: 'nightward', field: 'series' };
      mockDbAll.mockResolvedValueOnce(sampleRows).mockResolvedValueOnce([]);
      await routes['GET /api/v1/search'](mockReq, mockRes);
      results = mockRes.json.mock.calls[mockRes.json.mock.calls.length - 1][0];
      expect(results.map(r => r.id)).toEqual(['1']);

      // 3) field = 'title' with query 'council of crows' -> only Nightward 001
      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: true, sanitized: 'council of crows' });
      mockReq.query = { query: 'council of crows', field: 'title' };
      mockDbAll.mockResolvedValueOnce(sampleRows).mockResolvedValueOnce([]);
      await routes['GET /api/v1/search'](mockReq, mockRes);
      results = mockRes.json.mock.calls[mockRes.json.mock.calls.length - 1][0];
      expect(results.map(r => r.id)).toEqual(['1']);

      // 4) field = 'publisher' with query 'image' -> only Jackpot 001
      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: true, sanitized: 'image' });
      mockReq.query = { query: 'image', field: 'publisher' };
      mockDbAll.mockResolvedValueOnce(sampleRows).mockResolvedValueOnce([]);
      await routes['GET /api/v1/search'](mockReq, mockRes);
      results = mockRes.json.mock.calls[mockRes.json.mock.calls.length - 1][0];
      expect(results.map(r => r.id)).toEqual(['2']);
    });

    it('sorts search results by relevance (exact series/title > prefix > word match > character > summary mention)', async () => {
      // Simulate SQLite returning rows in insertion order where Jackpot and Jimmy's Little Rascals come first
      const unorderedRows = [
        {
          id: 'jackpot-1',
          name: 'Jackpot 001.cbz',
          path: '/media/comics/AfterShock/Jackpot/01.cbz',
          publisher: 'AfterShock',
          series: 'Jackpot',
          metadata: JSON.stringify({ Title: 'Jackpot #1', Series: 'Jackpot', Number: '1', Summary: 'For fans of Nightward and heist movies.' })
        },
        {
          id: 'jimmys-1',
          name: "Jimmy's Little Rascals 001.cbz",
          path: '/media/comics/AfterShock/Jimmys/01.cbz',
          publisher: 'AfterShock',
          series: "Jimmy's Little Rascals",
          metadata: JSON.stringify({ Title: "Jimmy's Little Rascals #1", Series: "Jimmy's Little Rascals", Number: '1', Summary: 'Written by Garth Ennis, who also wrote Nightward: Amphibian.' })
        },
        {
          id: 'jl-1',
          name: 'Harbour Guild 001.cbz',
          path: '/media/comics/DC/JL/01.cbz',
          publisher: 'DC Comics',
          series: 'Harbour Guild',
          metadata: JSON.stringify({ Title: 'The Totality', Series: 'Harbour Guild', Number: '1', Characters: 'Skywarden, Nightward, Marvelous Mae' })
        },
        {
          id: 'abs-nightward-1',
          name: 'Absolute Nightward 001.cbz',
          path: '/media/comics/DC/Absolute Nightward/01.cbz',
          publisher: 'DC Comics',
          series: 'Absolute Nightward',
          metadata: JSON.stringify({ Title: 'The Farm', Series: 'Absolute Nightward', Number: '1', Characters: 'Nightward' })
        },
        {
          id: 'nightward-gargoyle-1',
          name: 'Nightward Statue of Mockford 001.cbz',
          path: '/media/comics/DC/Nightward Gargoyle/01.cbz',
          publisher: 'DC Comics',
          series: 'Nightward: Statue of Mockford',
          metadata: JSON.stringify({ Title: 'Book One', Series: 'Nightward: Statue of Mockford', Number: '1', Characters: 'Nightward' })
        },
        {
          id: 'nightward-2',
          name: 'Nightward 002.cbz',
          path: '/media/comics/DC/Nightward/02.cbz',
          publisher: 'DC Comics',
          series: 'Nightward',
          metadata: JSON.stringify({ Title: 'Trust Fall', Series: 'Nightward', Number: '2', Characters: 'Nightward' })
        },
        {
          id: 'nightward-1',
          name: 'Nightward 001.cbz',
          path: '/media/comics/DC/Nightward/01.cbz',
          publisher: 'DC Comics',
          series: 'Nightward',
          metadata: JSON.stringify({ Title: 'Knife Trick', Series: 'Nightward', Number: '1', Characters: 'Nightward' })
        }
      ];

      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: true, sanitized: 'nightward' });
      mockReq.query = { query: 'nightward', field: 'all' };
      mockDbAll.mockResolvedValueOnce(unorderedRows).mockResolvedValueOnce([]);

      await routes['GET /api/v1/search'](mockReq, mockRes);
      const results = mockRes.json.mock.calls[mockRes.json.mock.calls.length - 1][0];

      expect(results.map(r => r.id)).toEqual([
        'nightward-1',
        'nightward-2',
        'nightward-gargoyle-1',
        'abs-nightward-1',
        'jl-1',
        'jackpot-1',
        'jimmys-1'
      ]);
    });

    it('hides rows whose format is not allowed by the settings', async () => {
      mockDeps.validateSearchQuery.mockReturnValueOnce({ valid: true, sanitized: 'amber wasp' });
      mockReq.query = { query: 'amber wasp' };
      mockDbAll
        .mockResolvedValueOnce([
          { id: 'cbz-1', name: 'mock-comic-001.cbz', path: '/media/comics/mock-comic-001.cbz', publisher: 'DC', series: 'Amber Wasp', metadata: '{}' },
          { id: 'cbr-1', name: 'mock-comic-002.cbr', path: '/media/comics/mock-comic-002.cbr', publisher: 'DC', series: 'Amber Wasp', metadata: '{}' }
        ])
        .mockResolvedValueOnce([]);

      await routes['GET /api/v1/search'](mockReq, mockRes);

      const results = mockRes.json.mock.calls[0][0];
      expect(results.map(r => r.id)).toEqual(['cbz-1']);
    });
  });

  describe('GET /api/v1/folders/:path(*)?', () => {
    it('returns root directories when path is root or empty', async () => {
      mockReq.params = { path: 'root' };
      await routes['GET /api/v1/folders/:path(*)?'](mockReq, mockRes);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: true,
          path: 'root',
          folders: expect.any(Array)
        })
      );
    });

    it('rejects unsafe paths with 403', async () => {
      const encoded = Buffer.from('/etc/shadow').toString('base64');
      mockReq.params = { path: encoded };
      await routes['GET /api/v1/folders/:path(*)?'](mockReq, mockRes);
      expect(mockRes.status).toHaveBeenCalledWith(403);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({ ok: false, message: 'Access denied' }));
    });

    it('hides file entries whose format is not allowed by the settings', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comics-now-formats-'));
      try {
        fs.writeFileSync(path.join(dir, 'mock-comic-001.cbz'), 'synthetic');
        fs.writeFileSync(path.join(dir, 'mock-comic-002.cbr'), 'synthetic');

        mockGetComicsDirectories.mockReturnValue([dir]);
        mockReq.user = { userId: 'test-admin', role: 'admin' };
        mockReq.params = { path: Buffer.from(dir).toString('base64') };

        await routes['GET /api/v1/folders/:path(*)?'](mockReq, mockRes);
        let payload = mockRes.json.mock.calls[mockRes.json.mock.calls.length - 1][0];
        expect(payload.comics.map(c => c.name)).toEqual(['mock-comic-001.cbz']);

        mockDeps.getAllowedFormats.mockReturnValue('both');
        await routes['GET /api/v1/folders/:path(*)?'](mockReq, mockRes);
        payload = mockRes.json.mock.calls[mockRes.json.mock.calls.length - 1][0];
        expect(payload.comics.map(c => c.name).sort()).toEqual([
          'mock-comic-001.cbz',
          'mock-comic-002.cbr'
        ]);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});
