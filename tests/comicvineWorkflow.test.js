/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// --- Helper to load and run ES modules in vm context ---
function loadClientScript(filepath, sandbox) {
  if (filepath.endsWith('metadata.js')) {
    const metaDir = path.join(path.dirname(filepath), 'metadata');
    if (fs.existsSync(metaDir)) {
      const subs = ['sanitizer.js', 'form-fields.js', 'url-tagger.js', 'display.js'];
      for (const sub of subs) {
        const subPath = path.join(metaDir, sub);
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
  }

  if (filepath.endsWith('comicvine.js')) {
    const cvDir = path.join(path.dirname(filepath), 'comicvine');
    if (fs.existsSync(cvDir)) {
      const subs = ['source-info.js', 'cover-preview.js', 'staging.js', 'candidate-card.js', 'search-api.js'];
      for (const sub of subs) {
        const subPath = path.join(cvDir, sub);
        if (fs.existsSync(subPath)) {
          const subContent = fs.readFileSync(subPath, 'utf8')
            .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
            .replace(/export\s+const\s+/g, 'var ')
            .replace(/export\s+let\s+/g, 'var ')
            .replace(/export\s+function\s+/g, 'function ')
            .replace(/export\s+async\s+function\s+/g, 'async function ')
            .replace(/\bexport\s+/g, '');
          vm.createContext(sandbox);
          new vm.Script(subContent).runInContext(sandbox);
        }
      }
    }
  }

  const fileContent = fs.readFileSync(filepath, 'utf8');
  const cleanContent = fileContent
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+\{[\s\S]*?\};?/g, '')
    .replace(/export\s+const\s+/g, 'var ')
    .replace(/export\s+let\s+/g, 'var ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/export\s+async\s+function\s+/g, 'async function ')
    .replace(/\bexport\s+/g, '');
  const script = new vm.Script(cleanContent);
  vm.createContext(sandbox);
  script.runInContext(sandbox);
  return sandbox;
}

describe('ComicVine Rework & Unsaved Changes Warning Integration', () => {
  let sandbox;

  beforeEach(() => {
    // 1. Setup Document HTML structure
    document.body.innerHTML = `
      <div id="metadata-content">
        <div id="metadata-subtabs"></div>
        <section id="metadata-sub-cv">
          <form id="search-form">
            <input id="cv-query" value="Nightward" />
            <select id="cv-resources">
              <option value="issue">Issue</option>
              <option value="volume">Volume</option>
            </select>
            <div id="cv-issue-number-container">
              <input id="search-issue-number" value="" />
            </div>
            <div id="cv-year-container">
              <input id="search-year" value="" />
            </div>
            <select id="cv-sort">
              <option value="">Relevance</option>
              <option value="name:asc">Name ↑</option>
              <option value="name:desc">Name ↓</option>
              <option value="cover_date:desc" class="cover-date-option">Cover date ↓</option>
              <option value="cover_date:asc" class="cover-date-option">Cover date ↑</option>
            </select>
          </form>
          <div id="cv-status"></div>
          <ul id="cv-results"></ul>
          <button id="cv-prev"></button>
          <button id="cv-next"></button>
          <div id="cv-page-info"></div>
        </section>
        <section id="metadata-sub-form">
          <form id="metadata-form">
            <input name="Title" value="Inspector Comics" />
            <input name="Series" value="Nightward" />
            <button type="submit">Save</button>
          </form>
          <div id="save-status"></div>
        </section>
      </div>
      <div id="library-view">
        <div class="comic-card" id="card-123">Comic Card</div>
      </div>
    `;

    // 2. Setup Sandbox Context
    sandbox = {
      window: window,
      document: document,
      console: console,
      state: {
        API_BASE_URL: 'http://localhost:3000',
        currentComic: { path: '/comics/issue.cbz' },
        metadataHasUnsavedChanges: false
      },
      escapeHtml: (str) => str,
      searchStatusDiv: document.getElementById('cv-status'),
      searchResultsUl: document.getElementById('cv-results'),
      searchForm: document.getElementById('search-form'),
      searchQueryInput: document.getElementById('cv-query'),
      metadataForm: document.getElementById('metadata-form'),
      saveStatusDiv: document.getElementById('save-status'),
      cvPrevBtn: document.getElementById('cv-prev'),
      cvNextBtn: document.getElementById('cv-next'),
      cvPageInfo: document.getElementById('cv-page-info'),
      confirm: jest.fn(),
      alert: jest.fn(),
      setTimeout: setTimeout,
      apiCall: jest.fn(),
      encodePath: (p) => p,
      ctButton: null,
      ctModal: null,
      ctScheduleInput: null,
      ctSaveBtn: null,
      ctApplyBtn: null,
      ctSkipBtn: null,
      ctConfirmYes: null,
      ctConfirmNo: null,
      ctClearOutputBtn: null,
      ctOutputDiv: null,
      ctRunBtn: null,
      ctTabSettings: null,
      ctTabMatches: null,
      ctTabOutput: null,
      ctTabSearch: null,
      ctTabLogs: null,
      ctTabManagement: null,
      ctContentSettings: null,
      ctContentMatches: null,
      ctContentOutput: null,
      ctContentSearch: null,
      ctContentLogs: null,
      ctContentManagement: null,
      ctMatchesBadge: null,
      clearDownloadsBtn: null
    };
    sandbox.globalThis = window;
  });

  // ==========================================
  // CLIENT-SIDE TEST CASE 1: Dynamic UI Constraints
  // ==========================================
  test('Dynamic UI Constraints: Volume disables Issue input and cover_date sorts', () => {
    loadClientScript(path.resolve(__dirname, '../public/js/comicvine.js'), sandbox);

    const resourcesEl = document.getElementById('cv-resources');
    const issueNumContainer = document.getElementById('cv-issue-number-container');
    const issueNumInput = document.getElementById('search-issue-number');
    const sortEl = document.getElementById('cv-sort');

    // Default is issue mode
    expect(resourcesEl.value).toBe('issue');
    expect(issueNumContainer.classList.contains('hidden')).toBe(false);
    expect(issueNumInput.disabled).toBe(false);

    // Switch to volume mode
    resourcesEl.value = 'volume';
    resourcesEl.dispatchEvent(new Event('change'));

    expect(issueNumContainer.classList.contains('hidden')).toBe(true);
    expect(issueNumInput.disabled).toBe(true);
    expect(issueNumInput.value).toBe('');

    // Sort options starting with cover_date should be hidden & disabled
    const coverDateOpts = Array.from(sortEl.options).filter(o => o.value.startsWith('cover_date:'));
    expect(coverDateOpts.length).toBe(2);
    coverDateOpts.forEach(opt => {
      expect(opt.disabled).toBe(true);
      expect(opt.classList.contains('hidden')).toBe(true);
    });

    // Switch back to issue mode
    resourcesEl.value = 'issue';
    resourcesEl.dispatchEvent(new Event('change'));

    expect(issueNumContainer.classList.contains('hidden')).toBe(false);
    expect(issueNumInput.disabled).toBe(false);
    coverDateOpts.forEach(opt => {
      expect(opt.disabled).toBe(false);
      expect(opt.classList.contains('hidden')).toBe(false);
    });
  });

  // ==========================================
  // CLIENT-SIDE TEST CASE 2: Unsaved Changes Click Interceptor
  // ==========================================
  test('Unsaved Changes: Global click intercepts navigating away from metadata', () => {
    // Load events script which registers click interceptor
    loadClientScript(path.resolve(__dirname, '../public/js/events.js'), sandbox);

    const otherCard = document.getElementById('card-123');
    const metadataPanel = document.getElementById('metadata-content');

    // Case A: No unsaved changes -> Event goes through normally without alert
    let clicked = false;
    otherCard.addEventListener('click', () => { clicked = true; });
    otherCard.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(clicked).toBe(true);
    expect(sandbox.confirm).not.toHaveBeenCalled();

    // Reset clicked state
    clicked = false;

    // Case B: Unsaved changes active -> clicking inside metadata panel passes through
    sandbox.state.metadataHasUnsavedChanges = true;
    metadataPanel.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(sandbox.confirm).not.toHaveBeenCalled();

    // Case C: Unsaved changes active -> click outside metadata prompts confirm
    sandbox.confirm.mockReturnValue(false); // User clicks Cancel on the confirm dialog
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    otherCard.dispatchEvent(clickEvent);

    expect(sandbox.confirm).toHaveBeenCalledWith(
      'You have unsaved changes in metadata. Are you sure you want to discard them?'
    );
    expect(clickEvent.defaultPrevented).toBe(true); // Navigation cancelled!
    expect(sandbox.state.metadataHasUnsavedChanges).toBe(true); // Flag remains true

    // Case D: Unsaved changes active -> user clicks OK to discard
    sandbox.confirm.mockClear();
    sandbox.confirm.mockReturnValue(true); // User clicks OK on confirm dialog
    const clickEventOk = new MouseEvent('click', { bubbles: true, cancelable: true });
    otherCard.dispatchEvent(clickEventOk);

    expect(sandbox.confirm).toHaveBeenCalled();
    expect(clickEventOk.defaultPrevented).toBe(false); // Navigation allowed!
    expect(sandbox.state.metadataHasUnsavedChanges).toBe(false); // Flag reset to false
  });

  // ==========================================
  // CLIENT-SIDE TEST CASE 3: Cover Preview Thumbnail Click
  // ==========================================
  test('Cover Preview: Thumbnail click opens modal and stops metadata autofill', async () => {
    // 1. Set up renderMetadataDisplay spy on state
    sandbox.state.renderMetadataDisplay = jest.fn();

    // Expose URLSearchParams and fetch to the VM context
    sandbox.URLSearchParams = URLSearchParams;
    sandbox.fetch = (...args) => sandbox.window.fetch(...args);

    // 2. Load comicvine script with window bindings appended
    loadClientScript(path.resolve(__dirname, '../public/js/comicvine.js'), sandbox);
    sandbox.window.cvState = sandbox.cvState;
    sandbox.window.performCvSearch = sandbox.performCvSearch;

    // 3. Set up a mock fetch to intercept search and detail API calls
    sandbox.window.fetch = jest.fn().mockImplementation((url) => {
      if (url.includes('/search/comicvine')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            total: 1,
            results: [
              {
                id: 12345,
                name: 'Nightward',
                type: 'issue',
                issueNumber: '1',
                image: {
                  thumb_url: 'thumb.jpg',
                  medium_url: 'medium.jpg'
                }
              }
            ]
          })
        });
      } else if (url.includes('/api/v1/comicvine/issue/')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            id: 12345,
            name: 'Nightward #1 Detailed'
          })
        });
      }
      return Promise.reject(new Error('Unknown URL: ' + url));
    });

    // Trigger search
    sandbox.window.cvState.lastQuery = 'Nightward';
    await sandbox.window.performCvSearch();

    // Verify search result was rendered
    const resultsUl = document.getElementById('cv-results');
    const li = resultsUl.querySelector('li');
    expect(li).toBeTruthy();

    const img = li.querySelector('img');
    expect(img).toBeTruthy();
    expect(img.src).toContain('thumb.jpg');

    // Check click handler on img
    const imgClickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    img.dispatchEvent(imgClickEvent);

    // Assert backdrop and modal are in document.body
    let backdrop = document.body.querySelector('#cover-preview-modal');
    expect(backdrop).toBeTruthy();

    // Verify the preview image inside backdrop has the correct high-res URL
    const previewImg = backdrop.querySelector('img');
    expect(previewImg).toBeTruthy();
    expect(previewImg.src).toContain('medium.jpg');

    // Verify backdrop title caption
    expect(backdrop.textContent).toContain('Nightward #1');

    // Confirm that event propagation was stopped and metadata autofill was NOT triggered
    expect(sandbox.state.renderMetadataDisplay).not.toHaveBeenCalled();

    // Click close button to close modal
    const closeBtn = backdrop.querySelector('button');
    expect(closeBtn).toBeTruthy();
    closeBtn.click();

    // Wait for the close animation & removal (300ms) using real setTimeout
    await new Promise(resolve => setTimeout(resolve, 350));

    // Backdrop should be removed from DOM
    backdrop = document.body.querySelector('#cover-preview-modal');
    expect(backdrop).toBeNull();

    // Now click the text/baseRow itself and verify it triggers metadata autofill
    const baseRow = li.querySelector('.cursor-pointer');
    baseRow.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    // Wait for async handler
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(sandbox.state.renderMetadataDisplay).toHaveBeenCalled();
  });

  test('Metadata Search Sanitization: Strips edition/issue from Series and clears redundant Title in frontend', () => {
    // Load metadata.js in sandbox
    loadClientScript(path.resolve(__dirname, '../public/js/metadata.js'), sandbox);

    // Test sanitizeMetadata directly in sandbox
    expect(typeof sandbox.sanitizeMetadata).toBe('function');
    const meta = {
      Series: 'Do a Moonleap [HC]',
      Title: 'Do a Moonleap #1',
      Number: ''
    };
    sandbox.sanitizeMetadata(meta);
    expect(meta.Series).toBe('Do a Moonleap');
    expect(meta.Title).toBe('');
    expect(meta.Number).toBe('1');

    // Test renderMetadataDisplay sanitizes before rendering
    sandbox.state.metadataForm = document.getElementById('metadata-form');
    sandbox.window.metadataForm = document.getElementById('metadata-form');
    const rawMeta = {
      Series: 'Nightward #01 - TPB',
      Title: 'Nightward #01',
      Number: ''
    };
    sandbox.renderMetadataDisplay(rawMeta, true);
    expect(rawMeta.Series).toBe('Nightward');
    expect(rawMeta.Title).toBe('');
    expect(rawMeta.Number).toBe('1');
  });
});

// ==========================================
// BACKEND TEST SUITE: Structured Search & Sorting
// ==========================================
describe('Backend ComicVine Search Rework & Sorting API', () => {
  let routes, mockDeps, router;

  beforeEach(() => {
    routes = {};
    router = {
      get: (path, handler) => {
        routes[path] = handler;
      }
    };

    mockDeps = {
      getComicVineApiKey: () => 'valid-api-key',
      cvFetchJson: jest.fn(),
      COMICVINE_API_URL: 'https://comicvine.gamespot.com/api',
      formatErrorMessage: (e) => e.message,
      resolvePath: (p) => p,
      isPathSafe: () => true,
      checkComicAccess: () => true,
      getComicsDirectories: () => [],
      createId: (p) => p,
      stripHtml: (s) => s,
      normalizeCvId: (id) => id
    };

    // Attach our routes to the mock router
    const attachRoutes = require('../server/routes/user/metadata');
    attachRoutes(router, mockDeps);
  });

  test('Fuzzy Fallback: In-memory fallback sorting is applied successfully', async () => {
    // 1. Mock ComicVine /search endpoint response
    mockDeps.cvFetchJson.mockResolvedValue({
      number_of_total_results: 3,
      results: [
        { id: 1, name: 'C - Comic Book', cover_date: '2020-05-01', api_detail_url: '/issue/1' },
        { id: 2, name: 'A - Comic Book', cover_date: '2022-05-01', api_detail_url: '/issue/2' },
        { id: 3, name: 'B - Comic Book', cover_date: '2021-05-01', api_detail_url: '/issue/3' }
      ]
    });

    const handler = routes['/api/v1/search/comicvine'];
    expect(handler).toBeDefined();

    // A. Test Name Ascending Sort
    const req = {
      query: { query: 'test', resources: 'issue', sort: 'name:asc' }
    };
    const res = {
      json: jest.fn()
    };

    await handler(req, res);

    expect(res.json).toHaveBeenCalled();
    const sortedByNameAsc = res.json.mock.calls[0][0].results;
    expect(sortedByNameAsc[0].name).toBe('A - Comic Book');
    expect(sortedByNameAsc[1].name).toBe('B - Comic Book');
    expect(sortedByNameAsc[2].name).toBe('C - Comic Book');

    // B. Test Cover Date Descending Sort
    res.json.mockClear();
    req.query.sort = 'cover_date:desc';

    await handler(req, res);

    const sortedByDateDesc = res.json.mock.calls[0][0].results;
    expect(sortedByDateDesc[0].name).toBe('A - Comic Book'); // 2022
    expect(sortedByDateDesc[1].name).toBe('B - Comic Book'); // 2021
    expect(sortedByDateDesc[2].name).toBe('C - Comic Book'); // 2020
  });

  test('Structured Search: Two-stage resolution searches volumes then issues', async () => {
    // 1. Mock structured search calls
    // First call is volumes lookup:
    mockDeps.cvFetchJson.mockResolvedValueOnce({
      results: [{ id: 101, name: 'Nightward (1940)', publisher: { name: 'DC Comics' }, start_year: '1940' }]
    });
    // Second call is issues lookup for volume 101, issue 12:
    mockDeps.cvFetchJson.mockResolvedValueOnce({
      number_of_total_results: 1,
      results: [{
        id: 9999,
        name: 'Nightward #12',
        issue_number: '12',
        cover_date: '1942-08-01',
        image: { thumb_url: 'cover.jpg' },
        volume: { id: 101, name: 'Nightward (1940)' }
      }]
    });

    const handler = routes['/api/v1/search/comicvine'];
    const req = {
      query: { query: 'Nightward', resources: 'issue', issueNumber: '12', year: '1940' }
    };
    const res = {
      json: jest.fn()
    };

    await handler(req, res);

    expect(mockDeps.cvFetchJson).toHaveBeenCalledTimes(2);
    expect(mockDeps.cvFetchJson.mock.calls[0][0]).toContain('/volumes/');
    expect(mockDeps.cvFetchJson.mock.calls[0][0]).toContain('filter=name%3ANightward%2Cstart_year%3A1940');
    expect(mockDeps.cvFetchJson.mock.calls[1][0]).toContain('/issues/');
    expect(mockDeps.cvFetchJson.mock.calls[1][0]).toContain('volume%3A4050-101');

    expect(res.json).toHaveBeenCalled();
    const result = res.json.mock.calls[0][0].results[0];
    expect(result.id).toBe(9999);
    expect(result.name).toBe('Nightward #12');
    expect(result.issueNumber).toBe('12');
    expect(result.publisher).toBe('DC Comics');
  });

  test('Lazy Loading: Fetches volume issues accurately', async () => {
    // Mock volume details lookup
    mockDeps.cvFetchJson.mockResolvedValueOnce({
      results: { name: 'Newt-Man', publisher: { name: 'Marvel' } }
    });
    // Mock issues list lookup
    mockDeps.cvFetchJson.mockResolvedValueOnce({
      results: [
        {
          id: 501,
          name: 'Issue #1',
          issue_number: '1',
          volume: { id: 202, name: 'Newt-Man' },
          cover_date: '1963-03-01'
        }
      ]
    });

    const handler = routes['/api/v1/comicvine/volume/:volumeId/issues'];
    expect(handler).toBeDefined();

    const req = {
      params: { volumeId: '202' }
    };
    const res = {
      json: jest.fn()
    };

    await handler(req, res);

    expect(mockDeps.cvFetchJson).toHaveBeenCalledTimes(2);
    expect(res.json).toHaveBeenCalled();
    const list = res.json.mock.calls[0][0];
    expect(list.length).toBe(1);
    expect(list[0].id).toBe(501);
    expect(list[0].name).toBe('Issue #1');
    expect(list[0].publisher).toBe('Marvel');
  });
});
