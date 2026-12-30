const attachMetadataRoutes = require('../server/routes/user/metadata');

describe('User Metadata Routes - External Search', () => {
  let router;
  let deps;
  let externalSearchHandler;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();

    router = {
      get: jest.fn((path, ...args) => {
        if (path === '/api/v1/search/external') {
          externalSearchHandler = args[args.length - 1];
        }
      }),
      post: jest.fn(),
      put: jest.fn(),
      delete: jest.fn()
    };

    deps = {
      dbGet: jest.fn(),
      log: jest.fn(),
      formatErrorMessage: jest.fn((err) => err.message),
      isPathSafe: jest.fn(() => true),
      resolvePath: jest.fn((p) => p),
      checkComicAccess: jest.fn(() => true),
      getComicsDirectories: jest.fn(() => ['/comics']),
      createId: jest.fn(() => '123'),
      getComicVineApiKey: jest.fn(() => 'cv-key'),
      cvFetchJson: jest.fn(),
      COMICVINE_API_URL: 'https://comicvine.gamespot.com/api',
      stripHtml: jest.fn((html) => html),
      normalizeCvId: jest.fn((id) => id)
    };
  });

  it('should forward search requests to Blackwells and Waterstones sidecar endpoint', async () => {
    attachMetadataRoutes(router, deps);

    // Mock global fetch
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue([
        {
          title: 'Clockkeepers',
          series: 'Clockkeepers',
          number: '1',
          publisher: 'DC Comics',
          cover_image_url: 'http://image.jpg',
          source_url: 'http://source.jpg'
        }
      ])
    });
    global.fetch = mockFetch;

    const req = {
      query: {
        source: 'blackwells',
        query: 'Clockkeepers'
      }
    };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    await externalSearchHandler(req, res);

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/search'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'X-Tagger-Token': expect.any(String)
        }),
        body: JSON.stringify({ source: 'blackwells', query: 'Clockkeepers' })
      })
    );
    expect(res.json).toHaveBeenCalled();
  });

  it('should return exact title for comic info without stripping it', async () => {
    let comicInfoHandler;
    router.get.mockImplementation((path, ...args) => {
      if (path === '/api/v1/comics/info') {
        comicInfoHandler = args[args.length - 1];
      }
    });

    attachMetadataRoutes(router, deps);

    deps.dbGet.mockImplementation(async (sql) => {
      if (sql.includes('SELECT metadata FROM comics')) {
        return {
          metadata: JSON.stringify({
            Title: 'Nightward #45',
            Series: 'Nightward',
            Number: '45'
          })
        };
      }
      return null;
    });

    const b64Path = Buffer.from('/comics/Nightward 45.cbz').toString('base64');
    const req = {
      query: { path: b64Path },
      user: { userId: 'admin', role: 'admin' }
    };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    await comicInfoHandler(req, res);

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        Title: 'Nightward #45',
        Series: 'Nightward',
        Number: '45'
      })
    );
  });

  it('should return GCD cover directly in external search without blocking ComicVine calls', async () => {
    attachMetadataRoutes(router, deps);

    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue([
        {
          title: 'Spawn #1',
          series: 'Spawn',
          number: '1',
          publisher: 'Image Comics',
          cover_image_url: 'https://files1.comics.org/img/gcd/covers_by_id/1/w400/123.jpg',
          source: 'gcd'
        }
      ])
    });
    global.fetch = mockFetch;

    const req = {
      query: {
        source: 'gcd',
        query: 'Spawn #1'
      }
    };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    await externalSearchHandler(req, res);

    expect(res.json).toHaveBeenCalled();
    const responseData = res.json.mock.calls[0][0];
    expect(responseData.results[0].image.medium_url).toBe('https://files1.comics.org/img/gcd/covers_by_id/1/w400/123.jpg');
    expect(deps.cvFetchJson).not.toHaveBeenCalled();
  });

  it('should dynamically proxy ComicVine cover when proxy/cover targets comics.org', async () => {
    let proxyCoverHandler;
    router.get.mockImplementation((path, ...args) => {
      if (path === '/api/v1/proxy/cover') {
        proxyCoverHandler = args[args.length - 1];
      }
    });

    attachMetadataRoutes(router, deps);

    deps.cvFetchJson.mockResolvedValue({
      results: [
        {
          volume: { name: 'Spawn' },
          issue_number: '1',
          image: {
            medium_url: 'https://comicvine.gamespot.com/spawn1_medium.jpg'
          }
        }
      ]
    });

    const mockImageBuffer = Buffer.from('fake-jpeg-image-bytes-data-more-than-100-bytes-12345678901234567890123456789012345678901234567890123456789012345678901234567890');
    const mockFetch = jest.fn().mockImplementation((url) => {
      if (url.includes('comicvine.gamespot.com')) {
        return Promise.resolve({
          ok: true,
          headers: { get: () => 'image/jpeg' },
          arrayBuffer: () => Promise.resolve(mockImageBuffer.buffer)
        });
      }
      return Promise.resolve({ ok: false });
    });
    global.fetch = mockFetch;

    const req = {
      query: {
        url: 'https://files1.comics.org/img/gcd/covers_by_id/1/w400/123.jpg',
        series: 'Spawn',
        issue: '1'
      }
    };
    const res = {
      setHeader: jest.fn(),
      send: jest.fn(),
      status: jest.fn().mockReturnThis(),
      end: jest.fn()
    };

    await proxyCoverHandler(req, res);

    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/jpeg');
    expect(res.send).toHaveBeenCalledWith(expect.any(Buffer));
  });

  it('should sanitize metadata in /api/v1/search/external', async () => {
    attachMetadataRoutes(router, deps);

    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue([
        {
          title: 'Nightward #1',
          series: 'Nightward #1 - TPB',
          number: '',
          publisher: 'DC Comics',
          cover_image_url: 'http://image.jpg'
        }
      ])
    });
    global.fetch = mockFetch;

    const req = {
      query: { source: 'all', query: 'Nightward' }
    };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    await externalSearchHandler(req, res);

    expect(res.json).toHaveBeenCalled();
    const body = res.json.mock.calls[0][0];
    const results = body.results;
    expect(results[0].fullMetadata.Series).toBe('Nightward');
    expect(results[0].fullMetadata.Title).toBe('');
    expect(results[0].fullMetadata.Number).toBe('1');
    expect(results[0].volumeName).toBe('Nightward');
    expect(results[0].issueNumber).toBe('1');
  });

  it('should sanitize metadata in /api/v1/comicvine/issue/:id', async () => {
    let issueHandler;
    router.get.mockImplementation((path, ...args) => {
      if (path === '/api/v1/comicvine/issue/:id') {
        issueHandler = args[args.length - 1];
      }
    });

    attachMetadataRoutes(router, deps);

    deps.cvFetchJson.mockResolvedValueOnce({
      results: {
        name: 'Nightward #1',
        issue_number: '1',
        description: 'First issue',
        volume: { name: 'Nightward (TPB)' },
        publisher: { name: 'DC Comics' }
      }
    });

    const req = { params: { id: '12345' } };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    await issueHandler(req, res);

    expect(res.json).toHaveBeenCalled();
    const data = res.json.mock.calls[0][0];
    expect(data.Series).toBe('Nightward');
    expect(data.Title).toBe('');
    expect(data.Number).toBe('1');
  });

  it('should sanitize metadata in /api/v1/comicvine/volume/:id', async () => {
    let volumeHandler;
    router.get.mockImplementation((path, ...args) => {
      if (path === '/api/v1/comicvine/volume/:id') {
        volumeHandler = args[args.length - 1];
      }
    });

    attachMetadataRoutes(router, deps);

    deps.cvFetchJson.mockResolvedValueOnce({
      results: {
        name: 'Nightward: The Council of Crows - TPB',
        description: 'A great collection',
        publisher: { name: 'DC Comics' },
        start_year: '2012',
        count_of_issues: 7
      }
    });

    const req = { params: { id: '67890' } };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    await volumeHandler(req, res);

    expect(res.json).toHaveBeenCalled();
    const data = res.json.mock.calls[0][0];
    expect(data.Series).toBe('Nightward: The Council of Crows');
    expect(data.Title).toBe('');
  });

  it('should filter out GCD results that contain [nn] or #[nn] text in number or title in /api/v1/search/external', async () => {
    attachMetadataRoutes(router, deps);

    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue([
        {
          source: 'gcd',
          title: '3-D Nightward (1953 series) #[nn]',
          series: '3-D Nightward (1953 series)',
          number: '[nn]'
        },
        {
          source: 'gcd',
          title: '3-D Nightward (1966 series) #[nn]',
          series: '3-D Nightward (1966 series)',
          number: '#[nn] #[nn]'
        },
        {
          source: 'gcd',
          title: 'Nightward #1',
          series: 'Nightward',
          number: '1'
        }
      ])
    });
    global.fetch = mockFetch;

    const req = { query: { source: 'gcd', query: 'Nightward' } };
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };

    await externalSearchHandler(req, res);

    expect(res.json).toHaveBeenCalled();
    const data = res.json.mock.calls[0][0];
    const results = data.results;
    expect(results.length).toBe(1);
    expect(results[0].issueNumber).toBe('1');
    expect(results[0].name).not.toContain('[nn]');
  });

  it('requires admin role on external metadata & ComicVine search routes while keeping /comics/info user-accessible', () => {
    const registered = {};
    const testRouter = {
      get: jest.fn((p, ...handlers) => { registered[p] = handlers; }),
      post: jest.fn()
    };
    const requireAdmin = jest.fn((req, res, next) => next());

    attachMetadataRoutes(testRouter, { ...deps, requireAdmin });

    for (const adminRoute of [
      '/api/v1/search/external',
      '/api/v1/search/comicvine',
      '/api/v1/comicvine/volume/:volumeId/issues',
      '/api/v1/comicvine/volume/:id',
      '/api/v1/comicvine/issue/:id'
    ]) {
      expect(registered[adminRoute]).toBeDefined();
      expect(registered[adminRoute]).toContain(requireAdmin);
    }

    expect(registered['/api/v1/comics/info']).toBeDefined();
    expect(registered['/api/v1/comics/info']).not.toContain(requireAdmin);
  });
});



