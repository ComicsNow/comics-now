const fs = require('fs');
const path = require('path');

// Mock the metadata service before requiring the router
jest.mock('../server/services/metadata', () => {
  const original = jest.requireActual('../server/services/metadata');
  return {
    ...original,
    writeComicInfoToCbz: jest.fn(),
  };
});

const { writeComicInfoToCbz } = require('../server/services/metadata');
const attachLibraryMgmtRoutes = require('../server/routes/admin/library-mgmt');

describe('Admin Library Management - Metadata Migration', () => {
  let router;
  let deps;
  let migrateHandler;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    writeComicInfoToCbz.mockReset();
    writeComicInfoToCbz.mockResolvedValue();

    router = {
      post: jest.fn((path, ...args) => {
        if (path === '/api/v1/admin/metadata/migrate') {
          migrateHandler = args[args.length - 1];
        }
      }),
      get: jest.fn(),
    };

    deps = {
      log: jest.fn(),
      dbAll: jest.fn(),
      dbGet: jest.fn(),
      dbRun: jest.fn(),
      getComicsDirectories: jest.fn(),
      scanLibrary: jest.fn(),
      getConfig: jest.fn(),
      moveLog: jest.fn(),
      registerMoveClient: jest.fn(),
      unregisterMoveClient: jest.fn(),
      getLogs: jest.fn(),
      getMoveLogs: jest.fn(),
      clearMoveLogs: jest.fn(),
      getRenameLogs: jest.fn(),
      isScanning: jest.fn(),
      formatErrorMessage: jest.fn((err) => err.message),
      isPathSafe: jest.fn(() => true),
      resolvePath: jest.fn((p) => p),
      createId: jest.fn((p) => 'id-' + path.basename(p)),
      saveMetadataToComic: jest.fn(),
      requireAdmin: jest.fn((req, res, next) => next()),
    };
  });

  it('should reject invalid migration modes', async () => {
    attachLibraryMgmtRoutes(router, deps);

    const req = { body: { mode: 'invalid-mode' } };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };

    await migrateHandler(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, message: 'Invalid mode' })
    );
  });

  it('should successfully migrate to sidecar mode', async () => {
    attachLibraryMgmtRoutes(router, deps);

    // Mock DB return with one CBZ and one CBR
    deps.dbAll.mockResolvedValue([
      {
        id: 'c1',
        path: '/comics/Motion Comics.cbz',
        metadata: JSON.stringify({ Series: 'Motion Comics', Number: '1', Publisher: 'DC' }),
      },
      {
        id: 'c2',
        path: '/comics/Inspector Comics.cbr',
        metadata: JSON.stringify({ Series: 'Inspector Comics', Number: '27', Publisher: 'DC' }),
      },
    ]);

    // Spy on fs methods
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const unlinkSpy = jest.spyOn(fs, 'unlinkSync').mockImplementation(() => {});
    const writeFileSpy = jest.spyOn(fs.promises, 'writeFile').mockResolvedValue();

    const req = { body: { mode: 'sidecar' } };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis(),
    };

    await migrateHandler(req, res);

    expect(res.json).toHaveBeenCalledWith({ ok: true, processed: 2 });

    // Verify sidecars are written to correct paths
    expect(writeFileSpy).toHaveBeenCalledWith(
      '/comics/Motion Comics.ComicInfo.xml',
      expect.stringContaining('<ComicInfo'),
      'utf-8'
    );
    expect(writeFileSpy).toHaveBeenCalledWith(
      '/comics/Inspector Comics.ComicInfo.xml',
      expect.stringContaining('<ComicInfo'),
      'utf-8'
    );

    // Check if legacy sidecars are unlinked
    expect(unlinkSpy).toHaveBeenCalledWith('/comics/Motion Comics.xml');
    expect(unlinkSpy).toHaveBeenCalledWith('/comics/Inspector Comics.xml');
  });

  it('should successfully migrate to archive mode and cleanup sidecars', async () => {
    attachLibraryMgmtRoutes(router, deps);

    deps.dbAll.mockResolvedValue([
      {
        id: 'c1',
        path: '/comics/Motion Comics.cbz',
        metadata: JSON.stringify({ Series: 'Motion Comics' }),
      },
      {
        id: 'c2',
        path: '/comics/Inspector Comics.cbr',
        metadata: JSON.stringify({ Series: 'Inspector Comics' }),
      },
    ]);

    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const unlinkSpy = jest.spyOn(fs, 'unlinkSync').mockImplementation(() => {});

    const req = { body: { mode: 'archive' } };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis(),
    };

    await migrateHandler(req, res);

    expect(res.json).toHaveBeenCalledWith({ ok: true, processed: 2 });

    // Internal zip write called for CBZ only
    expect(writeComicInfoToCbz).toHaveBeenCalledWith('/comics/Motion Comics.cbz', expect.any(String));

    // Cleanup both new and legacy sidecars
    expect(unlinkSpy).toHaveBeenCalledWith('/comics/Motion Comics.ComicInfo.xml');
    expect(unlinkSpy).toHaveBeenCalledWith('/comics/Motion Comics.xml');
    expect(unlinkSpy).toHaveBeenCalledWith('/comics/Inspector Comics.ComicInfo.xml');
    expect(unlinkSpy).toHaveBeenCalledWith('/comics/Inspector Comics.xml');
  });

  it('should successfully migrate to db mode and cleanup sidecars', async () => {
    attachLibraryMgmtRoutes(router, deps);

    deps.dbAll.mockResolvedValue([
      {
        id: 'c1',
        path: '/comics/Motion Comics.cbz',
        metadata: JSON.stringify({ Series: 'Motion Comics' }),
      },
    ]);

    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const unlinkSpy = jest.spyOn(fs, 'unlinkSync').mockImplementation(() => {});

    const req = { body: { mode: 'db' } };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis(),
    };

    await migrateHandler(req, res);

    expect(res.json).toHaveBeenCalledWith({ ok: true, processed: 1 });

    // Cleanup both new and legacy sidecars
    expect(unlinkSpy).toHaveBeenCalledWith('/comics/Motion Comics.ComicInfo.xml');
    expect(unlinkSpy).toHaveBeenCalledWith('/comics/Motion Comics.xml');
  });

  it('should preserve and save user-entered Title in POST /api/v1/comics/info', async () => {
    let saveInfoHandler;
    router.post.mockImplementation((path, ...args) => {
      if (path === '/api/v1/comics/info') {
        saveInfoHandler = args[args.length - 1];
      }
    });

    attachLibraryMgmtRoutes(router, deps);

    deps.dbGet.mockResolvedValue({ libraryMode: 'folder' });
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);

    const b64Path = Buffer.from('/comics/Nightward 45.cbz').toString('base64');
    const req = {
      query: { path: b64Path },
      body: {
        Title: 'Nightward #45',
        Series: 'Nightward',
        Number: '45',
        Publisher: 'DC Comics'
      }
    };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    await saveInfoHandler(req, res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    expect(deps.dbRun).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE comics SET metadata = ?'),
      expect.arrayContaining([
        expect.stringContaining('"Title":"Nightward #45"')
      ])
    );
  });

  it('should call saveMetadataToComic with preserveTitle: true when saving in metadata mode', async () => {
    let saveInfoHandler;
    router.post.mockImplementation((path, ...args) => {
      if (path === '/api/v1/comics/info') {
        saveInfoHandler = args[args.length - 1];
      }
    });

    attachLibraryMgmtRoutes(router, deps);

    deps.dbGet.mockResolvedValue({ libraryMode: 'metadata' });
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    const mockStat = jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 123456 });

    const b64Path = Buffer.from('/comics/Nightward 45.cbz').toString('base64');
    const req = {
      query: { path: b64Path },
      body: {
        Title: 'Nightward #45',
        Series: 'Nightward',
        Number: '45',
        Publisher: 'DC Comics'
      }
    };
    const res = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    await saveInfoHandler(req, res);

    expect(deps.saveMetadataToComic).toHaveBeenCalledWith(
      '/comics/Nightward 45.cbz',
      expect.objectContaining({ Title: 'Nightward #45' }),
      expect.objectContaining({ preserveTitle: true })
    );
    mockStat.mockRestore();
  });
});
