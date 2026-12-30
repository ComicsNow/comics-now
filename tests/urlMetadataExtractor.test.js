const {
  fetchUrlAsMarkdown,
  buildUrlMetadataPrompt,
  extractMetadataFromUrl,
  isSafeWebUrl,
  isPrivateOrReservedIP
} = require('../server/services/url-metadata-extractor');
const attachMetadataRoutes = require('../server/routes/user/metadata');

describe('URL Metadata Extractor Service & Route (TDD)', () => {
  describe('Service: url-metadata-extractor', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    describe('SSRF Protection (isSafeWebUrl)', () => {
      test('permits legitimate public HTTP and HTTPS comic URLs', () => {
        expect(isSafeWebUrl('https://leagueofcomicgeeks.com/comic/12345/nightward-1')).toBe(true);
        expect(isSafeWebUrl('http://comicvine.gamespot.com/nightward/4000-12345/')).toBe(true);
        expect(isSafeWebUrl('https://marvel.fandom.com/wiki/Leaping_Newt-Man_Vol_1_1')).toBe(true);
      });

      test('rejects loopback and local hostnames', () => {
        expect(isSafeWebUrl('http://127.0.0.1/secret')).toBe(false);
        expect(isSafeWebUrl('http://127.0.0.1:3000/api/v1/comics')).toBe(false);
        expect(isSafeWebUrl('http://localhost/admin')).toBe(false);
        expect(isSafeWebUrl('http://localhost:8000/')).toBe(false);
        expect(isSafeWebUrl('http://sub.localhost/')).toBe(false);
        expect(isSafeWebUrl('http://0.0.0.0/')).toBe(false);
        expect(isSafeWebUrl('http://[::1]/')).toBe(false);
      });

      test('rejects cloud metadata link-local endpoints', () => {
        expect(isSafeWebUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
        expect(isSafeWebUrl('http://169.254.169.254:80/computeMetadata/v1/')).toBe(false);
      });

      test('rejects RFC1918 private LAN IPs, alternate loopback, CGNAT, and IPv4-mapped IPv6', () => {
        expect(isSafeWebUrl('http://192.168.1.50:3000/api/v1/settings')).toBe(false);
        expect(isSafeWebUrl('http://10.0.0.1/')).toBe(false);
        expect(isSafeWebUrl('http://10.123.45.67:3200/')).toBe(false);
        expect(isSafeWebUrl('http://172.16.0.1/')).toBe(false);
        expect(isSafeWebUrl('http://172.31.255.255/')).toBe(false);
        expect(isSafeWebUrl('http://127.0.0.2:5000/')).toBe(false);
        expect(isSafeWebUrl('http://127.1/')).toBe(false);
        expect(isSafeWebUrl('http://0177.0.0.1/')).toBe(false);
        expect(isSafeWebUrl('http://[::ffff:127.0.0.1]:5000/')).toBe(false);
        expect(isSafeWebUrl('http://[::ffff:192.168.0.1]/')).toBe(false);
        expect(isSafeWebUrl('http://100.64.0.1/')).toBe(false);
        expect(isSafeWebUrl('http://internal.service.internal/')).toBe(false);
      });

      test('isPrivateOrReservedIP rejects extended IPv6 link-local (fe80::/10), ULA, multicast, uncompressed loopback, and IPv4-mapped forms', () => {
        const blockedIps = [
          'fe80::1',
          'fe90::1',
          'febf::1',
          '0:0:0:0:0:0:0:1',
          '0:0:0:0:0:0:0:0',
          '0:0:0:0:0:ffff:127.0.0.1',
          '::ffff:7f00:1',
          '::ffff:169.254.169.254',
          '::ffff:10.0.0.1',
          'fc00::1',
          'fd12::1',
          'ff02::1',
          '::1',
          '::',
          '0.0.0.0',
          '100.64.0.1'
        ];
        for (const ip of blockedIps) {
          expect(isPrivateOrReservedIP(ip)).toBe(true);
        }
        expect(isSafeWebUrl('http://[fe90::1]/')).toBe(false);
        expect(isSafeWebUrl('http://[febf::1]/')).toBe(false);
      });

      test('fetchUrlAsMarkdown rejects direct fallback when DNS resolves to private/loopback IP', async () => {
        const dns = require('dns').promises;
        jest.spyOn(dns, 'lookup').mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
        const fetchSpy = jest.fn()
          .mockRejectedValueOnce(new Error('Jina unreachable'));
        global.fetch = fetchSpy;

        await expect(fetchUrlAsMarkdown('https://rebind.example.com/comic'))
          .rejects.toThrow(/restricted|private|loopback/i);
        // Should only have called Jina, never the fallback URL directly
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      });

      test('fetchUrlAsMarkdown direct fallback disables automatic redirects', async () => {
        const dns = require('dns').promises;
        jest.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
        global.fetch = jest.fn()
          .mockRejectedValueOnce(new Error('Jina unreachable'))
          .mockResolvedValueOnce({
            ok: false,
            status: 302,
            headers: { get: () => 'http://127.0.0.1:5000/scheduler-info' },
            text: async () => ''
          });

        await expect(fetchUrlAsMarkdown('https://example.com/redirect-to-internal'))
          .rejects.toThrow(/redirect/i);
        expect(global.fetch).toHaveBeenNthCalledWith(
          2,
          'https://example.com/redirect-to-internal',
          expect.objectContaining({ redirect: 'manual' })
        );
      });

      test('rejects non-HTTP schemes and invalid URLs', () => {
        expect(isSafeWebUrl('file:///etc/passwd')).toBe(false);
        expect(isSafeWebUrl('ftp://ftp.example.com/dump')).toBe(false);
        expect(isSafeWebUrl('javascript:alert(1)')).toBe(false);
        expect(isSafeWebUrl('not a url')).toBe(false);
        expect(isSafeWebUrl(null)).toBe(false);
        expect(isSafeWebUrl('')).toBe(false);
      });

      test('fetchUrlAsMarkdown rejects unsafe SSRF URLs without network calls', async () => {
        const fetchSpy = jest.fn();
        global.fetch = fetchSpy;

        await expect(fetchUrlAsMarkdown('http://169.254.169.254/latest/meta-data/'))
          .rejects.toThrow(/restricted URL/i);
        expect(fetchSpy).not.toHaveBeenCalled();
      });
    });

    test('fetchUrlAsMarkdown requests clean Markdown from r.jina.ai', async () => {
      const mockMarkdown = '# Nightward (2016) #1\n**Writer:** Tom King\n**Artist:** David Finch\n**Publisher:** DC Comics';
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        text: async () => mockMarkdown
      });

      const result = await fetchUrlAsMarkdown('https://leagueofcomicgeeks.com/comic/12345/nightward-1');
      expect(result).toBe(mockMarkdown);
      expect(global.fetch).toHaveBeenCalledWith(
        'https://r.jina.ai/https://leagueofcomicgeeks.com/comic/12345/nightward-1',
        expect.objectContaining({
          headers: expect.objectContaining({
            Accept: 'text/plain, text/markdown'
          })
        })
      );
    });

    test('buildUrlMetadataPrompt includes filename, markdown content, and publisher codex', () => {
      const prompt = buildUrlMetadataPrompt({
        url: 'https://dc.fandom.com/wiki/Nightward_Vol_3_1',
        markdownContent: '# Nightward #1\nMockford City is under attack...',
        filename: 'Nightward 001 (2016).cbz',
        publisherCodex: ['DC Comics', 'Marvel', 'Image']
      });

      expect(prompt).toContain('Nightward 001 (2016).cbz');
      expect(prompt).toContain('Mockford City is under attack');
      expect(prompt).toContain('DC Comics');
      expect(prompt).toContain('ComicInfo');
    });

    test('extractMetadataFromUrl parses Gemini response and normalizes canonical ComicInfo fields', async () => {
      const fakeGeminiResponse = {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    Series: 'Nightward',
                    Number: '1',
                    Title: 'I Am Mockford Part 1',
                    Publisher: 'DC Comics',
                    Writer: 'Tom King',
                    Penciller: 'David Finch',
                    Inker: 'Matt Banning',
                    Colorist: 'Jordie Bellaire',
                    Letterer: 'John Workman',
                    CoverArtist: 'David Finch',
                    Summary: 'No one escapes Mockford intact.',
                    Year: 2016,
                    Month: 6,
                    CoverDate: '2016-06-15',
                    Characters: 'Nightward, Duke Thomas, Commissioner Gordon',
                    Teams: 'Bat-Family',
                    StoryArc: 'I Am Mockford',
                    StoryArcNumber: '1'
                  })
                }
              ]
            }
          }
        ]
      };

      global.fetch = jest.fn()
        // 1st call: Jina reader fetch
        .mockResolvedValueOnce({
          ok: true,
          text: async () => '# Nightward #1 Reviews and Credits'
        })
        // 2nd call: Gemini generateContent
        .mockResolvedValueOnce({
          ok: true,
          json: async () => fakeGeminiResponse
        });

      const result = await extractMetadataFromUrl({
        url: 'https://leagueofcomicgeeks.com/comic/12345/nightward-1',
        filename: 'Nightward 001 (2016).cbz',
        publisherCodex: ['DC Comics', 'Marvel'],
        apiKey: 'test-gemini-key'
      });

      expect(result.Series).toBe('Nightward');
      expect(result.Number).toBe('1');
      expect(result.Title).toBe('I Am Mockford Part 1');
      expect(result.Publisher).toBe('DC Comics');
      expect(result.Writer).toBe('Tom King');
      expect(result.Penciller).toBe('David Finch');
      expect(result.Characters).toContain('Nightward');
      expect(result.Web).toBe('https://leagueofcomicgeeks.com/comic/12345/nightward-1');

      // Gemini request body requests maximum thinking level
      const geminiPayload = JSON.parse(global.fetch.mock.calls[1][1].body);
      expect(geminiPayload.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'high' });
    });

    test('extractMetadataFromUrl clears Title if it is identical to Series (Redundant Title Rule)', async () => {
      const fakeGeminiResponse = {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    Series: 'Inspector Comics',
                    Number: '27',
                    Title: 'Inspector Comics',
                    Publisher: 'DC Comics'
                  })
                }
              ]
            }
          }
        ]
      };

      global.fetch = jest.fn()
        .mockResolvedValueOnce({
          ok: true,
          text: async () => 'Inspector Comics 27 text'
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => fakeGeminiResponse
        });

      const result = await extractMetadataFromUrl({
        url: 'https://example.com/det27',
        filename: 'Inspector Comics 027.cbz',
        apiKey: 'test-key'
      });

      expect(result.Series).toBe('Inspector Comics');
      expect(result.Title).toBe('');
    });
  });

  describe('Route: POST /api/v1/metadata/extract-from-url', () => {
    let router;
    let deps;
    let extractHandler;

    beforeEach(() => {
      router = {
        get: jest.fn(),
        post: jest.fn((path, ...args) => {
          if (path === '/api/v1/metadata/extract-from-url') {
            extractHandler = args[args.length - 1];
          }
        })
      };

      deps = {
        dbGet: jest.fn().mockImplementation((sql) => {
          if (sql.includes("key = 'geminiApiKey'")) return { value: JSON.stringify('test-gemini-key') };
          if (sql.includes("key = 'geminiCoverDailyCap'")) return { value: '450' };
          if (sql.includes("key = '_ext_cover_reset'")) return { value: '2026-10-22' };
          if (sql.includes("key = '_ext_cover_requests'")) return { value: '5' };
          return null;
        }),
        dbRun: jest.fn().mockResolvedValue({ changes: 1 }),
        dbAll: jest.fn().mockResolvedValue([{ publisher: 'DC Comics' }, { publisher: 'Marvel' }]),
        log: jest.fn(),
        formatErrorMessage: jest.fn((e) => e.message),
        isPathSafe: jest.fn(() => true),
        resolvePath: jest.fn((p) => p),
        checkComicAccess: jest.fn(() => true),
        getComicsDirectories: jest.fn(() => ['/comics']),
        createId: jest.fn(() => '123'),
        getComicVineApiKey: jest.fn(() => 'cv-key'),
        cvFetchJson: jest.fn(),
        COMICVINE_API_URL: 'https://comicvine.gamespot.com/api',
        stripHtml: jest.fn((h) => h),
        normalizeCvId: jest.fn((id) => id)
      };

      attachMetadataRoutes(router, deps);
    });

    test('registers POST /api/v1/metadata/extract-from-url route', () => {
      expect(extractHandler).toBeDefined();
      expect(typeof extractHandler).toBe('function');
    });

    test('returns 400 if url is missing', async () => {
      const req = { body: {}, user: { userId: 'default-user', role: 'admin' } };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

      await extractHandler(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringMatching(/url is required/i) })
      );
    });

    test('returns 400 if url targets an unsafe SSRF target', async () => {
      const req = {
        body: { url: 'http://169.254.169.254/latest/meta-data/' },
        user: { userId: 'default-user', role: 'admin' }
      };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

      await extractHandler(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringMatching(/restricted URL target/i) })
      );
    });

    test('returns 400 if Gemini API key is missing', async () => {
      deps.dbGet.mockResolvedValueOnce(null); // no key in db
      const req = { body: { url: 'https://example.com/comic/1' }, user: { userId: 'default-user', role: 'admin' } };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

      await extractHandler(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringMatching(/gemini api key is not configured/i) })
      );
    });

    test('returns 400 and does not call Gemini or increment quota when geminiCoverMatchEnabled is false', async () => {
      const urlExtractorService = require('../server/services/url-metadata-extractor');
      const geminiQuota = require('../server/services/gemini-quota');
      const extractSpy = jest.spyOn(urlExtractorService, 'extractMetadataFromUrl');
      const incrementSpy = jest.spyOn(geminiQuota, 'incrementDailyUsage');

      deps.dbGet.mockImplementation(async (sql) => {
        if (sql.includes("key = 'geminiApiKey'")) return { value: JSON.stringify('test-gemini-key') };
        if (sql.includes("key = 'geminiCoverMatchEnabled'")) return { value: 'false' };
        return null;
      });

      const req = { body: { url: 'https://example.com/comic/1' }, user: { userId: 'default-user', role: 'admin' } };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

      await extractHandler(req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringMatching(/gemini is disabled/i) })
      );
      expect(extractSpy).not.toHaveBeenCalled();
      expect(incrementSpy).not.toHaveBeenCalled();
    });

    test('returns 200 with extracted metadata on successful extraction and increments quota count', async () => {
      const urlExtractorService = require('../server/services/url-metadata-extractor');
      const geminiQuota = require('../server/services/gemini-quota');
      const incrementSpy = jest.spyOn(geminiQuota, 'incrementDailyUsage');

      jest.spyOn(urlExtractorService, 'extractMetadataFromUrl').mockResolvedValueOnce({
        Series: 'Nightward',
        Number: '1',
        Publisher: 'DC Comics',
        Writer: 'Tom King',
        Web: 'https://leagueofcomicgeeks.com/comic/123/nightward-1'
      });

      const req = {
        body: {
          url: 'https://leagueofcomicgeeks.com/comic/123/nightward-1',
          filename: 'Nightward 001.cbz'
        },
        user: { userId: 'default-user', role: 'admin' }
      };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

      await extractHandler(req, res);
      expect(incrementSpy).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          metadata: expect.objectContaining({
            Series: 'Nightward',
            Number: '1',
            Publisher: 'DC Comics'
          })
        })
      );
    });

    test('returns 429 when Gemini daily quota cap is reached', async () => {
      const geminiQuota = require('../server/services/gemini-quota');
      jest.spyOn(geminiQuota, 'incrementDailyUsage').mockResolvedValueOnce({
        allowed: false,
        count: 450
      });

      const req = {
        body: {
          url: 'https://leagueofcomicgeeks.com/comic/123/nightward-1',
          filename: 'Nightward 001.cbz'
        },
        user: { userId: 'default-user', role: 'admin' }
      };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };

      await extractHandler(req, res);
      expect(res.status).toHaveBeenCalledWith(429);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringMatching(/Daily Gemini API request cap.*reached/i)
        })
      );
    });
  });

  describe('Frontend: Tag from URL UI Integration', () => {
    const fs = require('fs');
    const path = require('path');
    const vm = require('vm');
    const { JSDOM } = require('jsdom');

    function loadClientScript(filepath, sandbox) {
      const dir = path.join(path.dirname(filepath), 'metadata');
      if (fs.existsSync(dir)) {
        const subs = ['sanitizer.js', 'form-fields.js', 'url-tagger.js', 'display.js'];
        for (const sub of subs) {
          const subPath = path.join(dir, sub);
          if (fs.existsSync(subPath)) {
            const subContent = fs.readFileSync(subPath, 'utf8')
              .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
              .replace(/\bexport\s+/g, '')
              .replace(/const\s+global\s*=/g, 'var global =')
              .replace(/const\s+renderContent\s*=/g, 'var renderContent =')
              .replace(/const\s+safeHtml\s*=/g, 'var safeHtml =')
              .replace(/const\s+clear\s*=/g, 'var clear =');
            vm.createContext(sandbox);
            new vm.Script(subContent).runInContext(sandbox);
          }
        }
      }

      const fileContent = fs.readFileSync(filepath, 'utf8');
      const cleanContent = fileContent
        .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
        .replace(/\bexport\s+/g, '')
        .replace(/const\s+global\s*=/g, 'var global =')
        + '\nwindow.renderMetadataDisplay = renderMetadataDisplay;\nwindow.createUrlTaggerBox = createUrlTaggerBox;\n';
      const script = new vm.Script(cleanContent);
      vm.createContext(sandbox);
      script.runInContext(sandbox);
      return sandbox;
    }

    test('renders Tag from Web URL box for admin users', () => {
      const dom = new JSDOM('<!DOCTYPE html><html><body><form id="metadata-form"></form></body></html>');
      const document = dom.window.document;
      const form = document.getElementById('metadata-form');

      const sandbox = {
        window: {
          syncManager: { userRole: 'admin' },
          currentMetadata: {},
          metadataForm: form
        },
        document,
        console,
        state: {
          syncManager: { userRole: 'admin' },
          metadataHasUnsavedChanges: false,
          metadataForm: form
        },
        escapeHtml: (s) => String(s || '')
      };

      loadClientScript(path.join(__dirname, '../public/js/metadata.js'), sandbox);
      sandbox.window.renderMetadataDisplay({ Series: 'Nightward', Number: '1' }, true);

      const tagContainer = form.querySelector('#tag-from-url-container');
      expect(tagContainer).not.toBeNull();

      const urlInput = form.querySelector('#tag-url-input');
      expect(urlInput).not.toBeNull();

      const extractBtn = form.querySelector('#tag-url-btn');
      expect(extractBtn).not.toBeNull();
      expect(extractBtn.textContent).toContain('Extract & Apply');
    });
  });

  describe('Route Authorization (requireAdmin)', () => {
    test('POST /api/v1/metadata/extract-from-url and /synthesize attach deps.requireAdmin middleware', () => {
      const postCalls = [];
      const mockRouter = {
        get: jest.fn(),
        post: jest.fn((routePath, ...handlers) => {
          postCalls.push({ routePath, handlers });
        })
      };
      const requireAdmin = jest.fn((req, res, next) => next());

      attachMetadataRoutes(mockRouter, {
        dbGet: jest.fn(),
        dbRun: jest.fn(),
        dbAll: jest.fn(),
        log: jest.fn(),
        formatErrorMessage: (e) => e.message,
        isPathSafe: () => true,
        resolvePath: (p) => p,
        checkComicAccess: () => true,
        getComicsDirectories: () => [],
        createId: () => 'id',
        getComicVineApiKey: () => '',
        cvFetchJson: jest.fn(),
        COMICVINE_API_URL: 'https://comicvine.gamespot.com/api',
        stripHtml: (s) => s,
        normalizeCvId: (id) => id,
        requireAdmin
      });

      const extractRoute = postCalls.find((c) => c.routePath === '/api/v1/metadata/extract-from-url');
      const synthRoute = postCalls.find((c) => c.routePath === '/api/v1/metadata/synthesize');
      expect(extractRoute).toBeDefined();
      expect(synthRoute).toBeDefined();
      expect(extractRoute.handlers).toContain(requireAdmin);
      expect(synthRoute.handlers).toContain(requireAdmin);
    });
  });
});
