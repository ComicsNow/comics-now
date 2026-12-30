const fs = require('fs');
const db = require('../server/db');
const { getCtLogs } = require('../server/logger');
const metadataService = require('../server/services/metadata');
const { runComicTagger, cancelComicTagger, isTaggerRunning, applyUserSelection, skipCurrentMatch, getPendingMatch } = require('../server/services/tagger');

describe('runComicTagger - Skip & Tagging Logic', () => {
  const originalFetch = global.fetch;
  let dbGetSpy;
  let dbRunSpy;
  let metaSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn().mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('/api/health')) {
        return {
          ok: true,
          json: async () => ({ status: 'ok', version: '1.0' })
        };
      }
      return {
        ok: true,
        json: async () => ({})
      };
    });
    dbGetSpy = jest.spyOn(db, 'dbGet').mockResolvedValue(null);
    dbRunSpy = jest.spyOn(db, 'dbRun').mockResolvedValue();
    metaSpy = jest.spyOn(metadataService, 'getComicInfoFromArchive').mockResolvedValue({});
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('skips book if already scanned and tagged successfully with unmodified file mtime', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'Nightward 01.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 10000 });

    // DB already contains this comic with matching mtimeMs and successful tagStatus
    dbGetSpy.mockResolvedValueOnce({
      id: 'mock-id',
      updatedAt: 10000,
      tagStatus: 'successful',
      series: 'Nightward',
      publisher: 'DC'
    });

    await runComicTagger();

    // /api/tag-file should NOT be called
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/tag-file'),
      expect.any(Object)
    );
    const logs = getCtLogs().map(l => l.message);
    expect(logs.some(m => m.includes('Already scanned and tagged'))).toBe(true);
  });

  test('processes book if file was modified on disk even if previously tagged', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'Nightward 01.cbz', isFile: () => true }
    ]);
    // Disk has newer mtimeMs
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 20000 });

    // Custom tag-file response
    global.fetch.mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('/api/health')) {
        return { ok: true, json: async () => ({ status: 'ok', version: '1.0' }) };
      }
      if (typeof url === 'string' && url.includes('/api/tag-file')) {
        return {
          ok: true,
          json: async () => ({
            status: 'tagged',
            matched_title: 'Nightward (2016) #1',
            confidence: 95,
            metadata: { series: 'Nightward', publisher: 'DC Comics', number: '1', year: '2016' }
          })
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    // DB contains older mtimeMs
    dbGetSpy.mockResolvedValueOnce({
      id: 'mock-id',
      updatedAt: 10000,
      tagStatus: 'successful',
      series: 'Nightward',
      publisher: 'DC'
    });

    // Archive check for checkFileSuccess
    metaSpy
      .mockResolvedValueOnce({}) // Before tagging / checkFileSuccess check
      .mockResolvedValueOnce({ Series: 'Nightward', Publisher: 'DC Comics', Number: '1', Year: '2016' }) // checkFileSuccess after tag
      .mockResolvedValueOnce({ Series: 'Nightward', Publisher: 'DC Comics', Number: '1', Year: '2016' }); // get db meta

    await runComicTagger();

    // /api/tag-file SHOULD be called because file was modified
    expect(global.fetch).toHaveBeenCalledWith('http://127.0.0.1:5000/api/tag-file', expect.any(Object));
    expect(dbRunSpy).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO comics'),
      expect.arrayContaining(['successful'])
    );
  });

  test('skips calling external APIs if archive file on disk already contains complete metadata', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'Skywarden 01.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 15000 });

    // Comic is not in DB or pending
    dbGetSpy.mockResolvedValueOnce(null);

    // Archive already has complete metadata
    metaSpy.mockResolvedValue({
      Series: 'Skywarden',
      Publisher: 'DC Comics',
      Number: '1',
      Year: '2018'
    });

    await runComicTagger();

    // /api/tag-file should NOT be called
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/tag-file'),
      expect.any(Object)
    );
    expect(dbRunSpy).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO comics'),
      expect.arrayContaining(['Skywarden', 'DC Comics', 'successful'])
    );
    const logs = getCtLogs().map(l => l.message);
    expect(logs.some(m => m.includes('Already contains complete metadata'))).toBe(true);
  });

  test('force scan re-evaluates and calls external APIs even if archive file on disk already contains complete metadata', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'Skywarden 01.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 15000 });

    global.fetch.mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('/api/health')) {
        return { ok: true, json: async () => ({ status: 'ok', version: '1.0' }) };
      }
      if (typeof url === 'string' && url.includes('/api/tag-file')) {
        return {
          ok: true,
          json: async () => ({
            status: 'tagged',
            matched_title: 'Skywarden (2018) #1',
            confidence: 98,
            metadata: { series: 'Skywarden', publisher: 'DC Comics', number: '1', year: '2018' }
          })
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    dbGetSpy.mockResolvedValueOnce(null);

    // Archive already has complete metadata
    metaSpy.mockResolvedValue({
      Series: 'Skywarden',
      Publisher: 'DC Comics',
      Number: '1',
      Year: '2018'
    });

    // Run with force: true
    await runComicTagger({ force: true });

    // /api/tag-file MUST be called because force: true was requested
    expect(global.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:5000/api/tag-file',
      expect.objectContaining({
        body: expect.stringContaining('"force_reprocess":true')
      })
    );
  });

  test('skips previously failed comic if file is unmodified unless force is specified', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'Unknown 01.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 10000 });

    // DB has failed comic with matching mtimeMs
    dbGetSpy.mockResolvedValueOnce({
      id: 'mock-id',
      updatedAt: 10000,
      tagStatus: 'failed'
    });

    metaSpy.mockResolvedValue({});

    await runComicTagger({ force: false });

    // External tagger not called
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/tag-file'),
      expect.any(Object)
    );
    const logs = getCtLogs().map(l => l.message);
    expect(logs.some(m => m.includes('Previously scanned with no match (file unmodified)'))).toBe(true);
  });

  test('processes previously failed comic when force is true', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'Unknown 01.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 10000 });

    global.fetch.mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('/api/health')) {
        return { ok: true, json: async () => ({ status: 'ok', version: '1.0' }) };
      }
      if (typeof url === 'string' && url.includes('/api/tag-file')) {
        return {
          ok: true,
          json: async () => ({
            status: 'failed',
            matched_title: null,
            confidence: 0,
            metadata: null
          })
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    // DB has failed comic with matching mtimeMs
    dbGetSpy.mockResolvedValueOnce({
      id: 'mock-id',
      updatedAt: 10000,
      tagStatus: 'failed'
    });

    metaSpy.mockResolvedValue({});

    await runComicTagger({ force: true });

    // External tagger MUST be called because force: true
    expect(global.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:5000/api/tag-file',
      expect.objectContaining({
        body: expect.stringContaining('"force_reprocess":true')
      })
    );
  });

  test('buildComicInfoXml correctly serializes list fields into comma-separated strings', () => {
    const xml = metadataService.buildComicInfoXml({
      Series: 'Amber Beacon',
      Number: '1',
      Publisher: 'DC Comics',
      Characters: ['Hal Jordan', 'Sinestro', 'Carol Ferris'],
      Teams: ['Amber Beacon Corps', 'Harbour Guild'],
      Genre: ['Superhero', 'Sci-Fi'],
      Writer: 'Geoff Johns'
    });

    expect(xml).toContain('<Series>Amber Beacon</Series>');
    expect(xml).toContain('<Characters>Hal Jordan, Sinestro, Carol Ferris</Characters>');
    expect(xml).toContain('<Teams>Amber Beacon Corps, Harbour Guild</Teams>');
    expect(xml).toContain('<Genre>Superhero, Sci-Fi</Genre>');
  });

  test('buildComicInfoXml retains Series and strips Title when Title and Series match', () => {
    const xml = metadataService.buildComicInfoXml({
      Title: 'Nightward: Day Zero',
      Series: 'Nightward: Day Zero',
      Number: '1',
      Publisher: 'DC Comics'
    });

    expect(xml).toContain('<Series>Nightward: Day Zero</Series>');
    expect(xml).not.toContain('<Title>');
  });

  test('buildComicInfoXml retains Series and strips Title when Title is Series with issue number or suffix', () => {
    // Exactly like the user scenario: "Do a Moonleap Black and White #3" vs "Do a Moonleap Black and White"
    const xmlWithHash = metadataService.buildComicInfoXml({
      Title: 'Do a Moonleap Black and White #3',
      Series: 'Do a Moonleap Black and White',
      Number: '3',
      Publisher: 'Image'
    });
    expect(xmlWithHash).toContain('<Series>Do a Moonleap Black and White</Series>');
    expect(xmlWithHash).toContain('<Number>3</Number>');
    expect(xmlWithHash).not.toContain('<Title>');

    // With bare digit at the end: "Do a Moonleap Black and White 3"
    const xmlWithDigit = metadataService.buildComicInfoXml({
      Title: 'Do a Moonleap Black and White 3',
      Series: 'Do a Moonleap Black and White',
      Number: '3',
      Publisher: 'Image'
    });
    expect(xmlWithDigit).toContain('<Series>Do a Moonleap Black and White</Series>');
    expect(xmlWithDigit).not.toContain('<Title>');

    // Distinct story title: "The Loss of Greta Stone"
    const xmlDistinct = metadataService.buildComicInfoXml({
      Title: 'The Loss of Greta Stone',
      Series: 'The Leaping Newt-Man',
      Number: '121',
      Publisher: 'Marvel Comics'
    });
    expect(xmlDistinct).toContain('<Series>The Leaping Newt-Man</Series>');
    expect(xmlDistinct).toContain('<Title>The Loss of Greta Stone</Title>');
    expect(xmlDistinct).toContain('<Number>121</Number>');
  });

  test('isTitleSameAsSeries accurately detects redundant titles', () => {
    expect(metadataService.isTitleSameAsSeries('Do a Moonleap Black and White #3', 'Do a Moonleap Black and White')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('Do a Moonleap Black and White 3', 'Do a Moonleap Black and White')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('Do a Moonleap Black and White #03 (of 3)', 'Do a Moonleap Black and White')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('Do a Moonleap Black and White', 'Do a Moonleap Black and White')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('Do a Moonleap TP', 'Do A Moonleap')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('HC', 'GoSt')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('Nightward #45', 'Nightward')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('Nightward 45', 'Nightward')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('100 Bullets #5', '100 Bullets')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('100 Bullets 5', '100 Bullets')).toBe(true);
    expect(metadataService.isTitleSameAsSeries('Nightward: Day Zero', 'Nightward')).toBe(false);
    expect(metadataService.isTitleSameAsSeries('The Loss of Greta Stone', 'The Leaping Newt-Man')).toBe(false);
    expect(metadataService.isTitleSameAsSeries('Volume 1: The Council of Crows', 'Nightward')).toBe(false);
  });

  test('buildComicInfoXml strips format tags (TPB, HC, HB, Paperback, Digital) from Title and Series', () => {
    const xml = metadataService.buildComicInfoXml({
      Title: 'QX Finest: War – The Tall Six (digital)',
      Series: 'QX Finest: War – The Tall Six TPB',
      Number: '1',
      Publisher: 'DC Comics'
    });

    // Since Title and Series both resolve to 'QX Finest: War – The Tall Six', Title is stripped and Series is retained
    expect(xml).toContain('<Series>QX Finest: War – The Tall Six</Series>');
    expect(xml).not.toContain('<Title>');
    expect(xml).not.toContain('TPB');
    expect(xml).not.toContain('digital');
  });

  test('cleanFormatAndEdition correctly strips format terms', () => {
    expect(metadataService.cleanFormatAndEdition('Nightward: Day Zero (TPB)')).toBe('Nightward: Day Zero');
    expect(metadataService.cleanFormatAndEdition('Nightward: Day Zero [HC]')).toBe('Nightward: Day Zero');
    expect(metadataService.cleanFormatAndEdition('Nightward: Day Zero {HB}')).toBe('Nightward: Day Zero');
    expect(metadataService.cleanFormatAndEdition('Nightward: Day Zero (Paperback)')).toBe('Nightward: Day Zero');
    expect(metadataService.cleanFormatAndEdition('Nightward: Day Zero - Hardcover')).toBe('Nightward: Day Zero');
    expect(metadataService.cleanFormatAndEdition('Nightward: Day Zero - Trade Paperback')).toBe('Nightward: Day Zero');
    expect(metadataService.cleanFormatAndEdition('Nightward: Day Zero SC')).toBe('Nightward: Day Zero');
    expect(metadataService.cleanFormatAndEdition('Nightward: Day Zero GN')).toBe('Nightward: Day Zero');
    expect(metadataService.cleanFormatAndEdition('QX Finest - War - TPB')).toBe('QX Finest - War');
    expect(metadataService.cleanFormatAndEdition('Nightward: Silicon Verdict')).toBe('Nightward: Silicon Verdict');
  });

  test('review and candidate selection applies tag and cleanly resolves user selection', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'QX Finest Amber Beacon.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 10000 });
    dbGetSpy.mockResolvedValueOnce(null);

    // Mock review response from tagger engine
    global.fetch.mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('/api/health')) {
        return { ok: true, json: async () => ({ status: 'ok', version: '1.0' }) };
      }
      if (typeof url === 'string' && url.includes('/api/tag-file')) {
        return {
          ok: true,
          json: async () => ({
            status: 'review',
            confidence: 65,
            candidates: [
              {
                score: 65,
                source: 'comicvine',
                metadata: {
                  title: 'QX Finest: Amber Beacon - The Copper Age Vol 1',
                  publisher: 'DC Comics',
                  number: '1',
                  characters: ['Hal Jordan', 'Guy Gardner']
                }
              }
            ]
          })
        };
      }
      if (typeof url === 'string' && url.includes('/api/apply-tag')) {
        return { ok: true, json: async () => ({ status: 'success' }) };
      }
      return { ok: true, json: async () => ({}) };
    });

    metaSpy
      .mockResolvedValueOnce({}) // Check 2 before tagging (not already complete)
      .mockResolvedValueOnce({ Series: 'QX Finest: Amber Beacon - The Copper Age Vol 1', Publisher: 'DC Comics', Number: '1', Year: '2024' }) // checkFileSuccess in applyUserSelection
      .mockResolvedValueOnce({ Series: 'QX Finest: Amber Beacon - The Copper Age Vol 1', Publisher: 'DC Comics', Number: '1', Year: '2024' }); // getComicInfoFromArchive in applyUserSelection

    const runPromise = runComicTagger();

    // Wait until tagger enters pending match state
    while (!getPendingMatch()) {
      await new Promise(r => setTimeout(r, 10));
    }

    const pending = getPendingMatch();
    expect(pending).toBeTruthy();
    expect(pending.matches.length).toBe(1);
    expect(pending.matches[0].title).toBe('QX Finest: Amber Beacon - The Copper Age Vol 1');

    // Apply selection
    await applyUserSelection(['1']);

    await runPromise;

    expect(dbRunSpy).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO comics'),
      expect.arrayContaining(['QX Finest: Amber Beacon - The Copper Age Vol 1', 'DC Comics', 'successful'])
    );
    expect(getPendingMatch()).toBeNull();
  });

  test('cancelling scan during low-confidence review preserves match state and allows user to apply selection after cancellation', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'Newt-Man 01.cbz', isFile: () => true },
      { name: 'Newt-Man 02.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 10000 });
    dbGetSpy.mockResolvedValue(null);

    global.fetch.mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('/api/health')) {
        return { ok: true, json: async () => ({ status: 'ok', version: '1.0' }) };
      }
      if (typeof url === 'string' && url.includes('/api/tag-file')) {
        return {
          ok: true,
          json: async () => ({
            status: 'review',
            confidence: 72,
            candidates: [
              {
                score: 72,
                source: 'comicvine',
                metadata: {
                  title: 'The Leaping Newt-Man #1',
                  publisher: 'Marvel Comics',
                  number: '1',
                  year: '1963'
                }
              }
            ]
          })
        };
      }
      if (typeof url === 'string' && url.includes('/api/apply-tag')) {
        return { ok: true, json: async () => ({ status: 'success' }) };
      }
      return { ok: true, json: async () => ({}) };
    });

    metaSpy
      .mockResolvedValueOnce({}) // Check 2 before tagging (not already complete)
      .mockResolvedValueOnce({ Series: 'The Leaping Newt-Man', Publisher: 'Marvel Comics', Number: '1', Year: '1963' }) // checkFileSuccess in applyUserSelection
      .mockResolvedValueOnce({ Series: 'The Leaping Newt-Man', Publisher: 'Marvel Comics', Number: '1', Year: '1963' }); // getComicInfoFromArchive in applyUserSelection

    const runPromise = runComicTagger();

    // Wait until review required state is reached
    while (!getPendingMatch()) {
      await new Promise(r => setTimeout(r, 10));
    }

    expect(isTaggerRunning()).toBe(true);
    expect(getPendingMatch()).toBeTruthy();
    expect(getPendingMatch().fileName).toBe('Newt-Man 01.cbz');

    // User cancels the scan while review is pending
    const cancelled = cancelComicTagger();
    expect(cancelled).toBe(true);

    // Scan loop should cleanly exit
    await runPromise;
    expect(isTaggerRunning()).toBe(false);

    // CRITICAL: Pending match must STILL be available for review in the Matches tab
    const pendingAfterCancel = getPendingMatch();
    expect(pendingAfterCancel).toBeTruthy();
    expect(pendingAfterCancel.fileName).toBe('Newt-Man 01.cbz');
    expect(pendingAfterCancel.waitingForResponse).toBe(true);
    expect(pendingAfterCancel.matches.length).toBe(1);

    // User now applies candidate #1 from the review tab
    await applyUserSelection(['1']);

    expect(dbRunSpy).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO comics'),
      expect.arrayContaining(['The Leaping Newt-Man', 'Marvel', 'successful'])
    );

    // Once applied, pending match state should be cleared
    expect(getPendingMatch()).toBeNull();
  });

  test('cancelling scan during low-confidence review allows user to skip match after cancellation', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'X-Men 01.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 10000 });
    dbGetSpy.mockResolvedValue(null);

    global.fetch.mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('/api/health')) {
        return { ok: true, json: async () => ({ status: 'ok', version: '1.0' }) };
      }
      if (typeof url === 'string' && url.includes('/api/tag-file')) {
        return {
          ok: true,
          json: async () => ({
            status: 'review',
            confidence: 60,
            candidates: [
              {
                score: 60,
                source: 'gcd',
                metadata: { title: 'Uncanny X-Men #1', publisher: 'Marvel', number: '1' }
              }
            ]
          })
        };
      }
      return { ok: true, json: async () => ({}) };
    });

    metaSpy.mockResolvedValue({});

    const runPromise = runComicTagger();

    while (!getPendingMatch()) {
      await new Promise(r => setTimeout(r, 10));
    }

    expect(getPendingMatch().fileName).toBe('X-Men 01.cbz');

    // Cancel scan
    cancelComicTagger();
    await runPromise;

    expect(isTaggerRunning()).toBe(false);
    expect(getPendingMatch()).not.toBeNull();

    // User skips the match
    await skipCurrentMatch();

    expect(dbRunSpy).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO comics'),
      expect.arrayContaining(['X-Men 01.cbz', 'failed'])
    );
    expect(getPendingMatch()).toBeNull();
  });

  test('considers collected edition with Volume but without Number as complete metadata', async () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    jest.spyOn(fs.promises, 'readdir').mockResolvedValue([
      { name: 'Fantastic Four Epic Collection v26.cbz', isFile: () => true }
    ]);
    jest.spyOn(fs.promises, 'stat').mockResolvedValue({ mtimeMs: 20000 });

    metaSpy.mockResolvedValue({
      Series: 'Fantastic Four Epic Collection',
      Publisher: 'Marvel',
      Year: '2026',
      Volume: '26'
      // Notice Number is omitted/undefined
    });

    await runComicTagger();

    // /api/tag-file should NOT be called because checkFileSuccess succeeds with Volume
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/tag-file'),
      expect.any(Object)
    );
    expect(dbRunSpy).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO comics'),
      expect.arrayContaining(['successful'])
    );
  });
});
