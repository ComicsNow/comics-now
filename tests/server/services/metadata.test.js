const fs = require('fs');
const path = require('path');
const os = require('os');
const archiver = require('archiver');

// Mock config module to control metadata storage mode (standard state mock)
jest.mock('../../../server/config', () => ({
  getMetadataStorage: jest.fn(() => 'archive')
}));

const { getMetadataStorage } = require('../../../server/config');
const {
  buildComicInfoXml,
  getComicInfoFromArchive,
  saveMetadataToComic,
  normalizePublisher,
  cleanDescription,
  resolveCreatorRoles,
  cleanFormatAndEdition,
  splitVolumeSeriesAndTitle,
  isTitleSameAsSeries,
  sanitizeMetadata
} = require('../../../server/services/metadata');
const { writeComicInfoNative } = require('../../../server/services/metadata/archive');

// Utility helper to create a real ZIP archive with internal ComicInfo.xml
function createRealCbzFile(filePath, internalXmlContent) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(filePath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);

    if (internalXmlContent) {
      archive.append(internalXmlContent, { name: 'ComicInfo.xml' });
    }
    archive.append('mock-image-data-page-1', { name: '001.jpg' });

    archive.finalize();
  });
}

describe('Metadata Service - Real Integration Tests (No Mock filesystem)', () => {
  let tempDir;

  beforeEach(() => {
    jest.clearAllMocks();
    // Create a real temporary folder on disk for each test
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comics-now-test-'));
  });

  afterEach(() => {
    // Recursively clean up the temp folder on disk
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe('normalizePublisher', () => {
    it('should normalize canonical names correctly', () => {
      expect(normalizePublisher('DC')).toBe('DC Comics');
      expect(normalizePublisher('dc')).toBe('DC Comics');
      expect(normalizePublisher('DC Comics')).toBe('DC Comics');
      expect(normalizePublisher('image comics')).toBe('Image');
      expect(normalizePublisher('imagev comics')).toBe('Image');
      expect(normalizePublisher('Image')).toBe('Image');
      expect(normalizePublisher('Oni Press,US')).toBe('Oni Press');
      expect(normalizePublisher('Dark Horse Comics,U.S.')).toBe('Dark Horse Comics');
      expect(normalizePublisher('Boom Studios')).toBe('Boom! Studios');
    });

    it('should match against database codex', () => {
      const codex = ['DC Comics', 'Image', 'Top Shelf', 'Boom! Studios', 'Panini Comics'];
      expect(normalizePublisher('Top Shelf Productions', codex)).toBe('Top Shelf');
      expect(normalizePublisher('Panini', codex)).toBe('Panini Comics');
    });
  });

  describe('cleanDescription', () => {
    it('should strip specification dumps and tables', () => {
      const junkOni = 'Publisher informationPublisher:Oni Press,USISBN:9798894880884Number of pages:240Dimensions:287x196x18mmWeight:970 gLanguage:English';
      expect(cleanDescription(junkOni)).toBe('');

      const junkDh = 'Publisher informationPublisher:Dark Horse Comics,U.S.ISBN:9781506753249Number of pages:88Dimensions:282x220mmLanguage:English';
      expect(cleanDescription(junkDh)).toBe('');
    });

    it('should strip bookstore ads, reviews boilerplates, and placeholders', () => {
      const boilerplate = 'Read reviews and discussion of QX Finest: War – The Tall Six Depart TP from Bob Fenner, published by DC Comics';
      expect(cleanDescription(boilerplate)).toBe('');

      const realWithPromo = 'Synopsis: Duncan was the naive son of a minor nobleman. Available now from Waterstones.';
      expect(cleanDescription(realWithPromo)).toBe('Duncan was the naive son of a minor nobleman.');

      expect(cleanDescription('No description available.')).toBe('');
      expect(cleanDescription('No synopsis available.')).toBe('');
      expect(cleanDescription("Why choose Blackwell's? Free UK delivery on orders over £25.")).toBe('');
    });

    it('should discard foreign language descriptions (German, French, Spanish)', () => {
      const germanDesc = 'Der junge Perry Potter-Mock wird von einer radioaktiven Molch gebissen und erhält übermenschliche Kräfte.';
      expect(cleanDescription(germanDesc)).toBe('');

      const frenchDesc = 'Une aventure palpitante où le jeune héros découvre ses pouvoirs et affronte de dangereux ennemis.';
      expect(cleanDescription(frenchDesc)).toBe('');

      const spanishDesc = 'Una historia increíble donde los héroes unen sus fuerzas para salvar el mundo de una terrible amenaza.';
      expect(cleanDescription(spanishDesc)).toBe('');

      const englishDesc = 'Perry Potter-Mock gains extraordinary powers after being bitten by a radioactive spider in this classic origin story.';
      expect(cleanDescription(englishDesc)).toBe('Perry Potter-Mock gains extraordinary powers after being bitten by a radioactive spider in this classic origin story.');
    });
  });

  describe('isForeignPublisher', () => {
    const { isForeignPublisher } = require('../../../server/services/metadata');
    it('should identify foreign reprint publishers correctly while allowing library publishers', () => {
      expect(isForeignPublisher('Planeta DeAgostini')).toBe(true);
      expect(isForeignPublisher('Editorial Televisa')).toBe(true);
      expect(isForeignPublisher('Editora Abril')).toBe(true);
      expect(isForeignPublisher('ECC Ediciones')).toBe(true);
      expect(isForeignPublisher('Carlsen Verlag')).toBe(true);
      expect(isForeignPublisher('Glénat')).toBe(true);
      expect(isForeignPublisher('Panini Comics')).toBe(true);
      expect(isForeignPublisher('Panini Verlag')).toBe(true);

      // Publishers existing in library are removed from blacklist
      const libraryCodex = ['Cross Cult', 'Delcourt', 'Norma Editorial', 'Splitter'];
      expect(isForeignPublisher('Cross Cult', libraryCodex)).toBe(false);
      expect(isForeignPublisher('Delcourt', libraryCodex)).toBe(false);
      expect(isForeignPublisher('Norma Editorial', libraryCodex)).toBe(false);
      expect(isForeignPublisher('Splitter', libraryCodex)).toBe(false);
      expect(isForeignPublisher('DC Comics')).toBe(false);
      expect(isForeignPublisher('Marvel')).toBe(false);
      expect(isForeignPublisher('Image')).toBe(false);
      expect(isForeignPublisher('Oni Press')).toBe(false);
      expect(isForeignPublisher('Dark Horse Comics')).toBe(false);

      // Codex override test
      const codex = ['Carlsen Verlag', 'Glénat'];
      expect(isForeignPublisher('Carlsen Verlag', codex)).toBe(false);
      expect(isForeignPublisher('Glénat', codex)).toBe(false);
    });
  });

  describe('buildComicInfoXml', () => {
    it('should generate well-formed XML from metadata object with normalized fields', () => {
      const metadata = {
        Series: 'Leaping Newt-Man',
        Number: '1',
        Publisher: 'Marvel Comics',
        Year: '1963',
        Writer: 'Stan Lee',
      };
      const xml = buildComicInfoXml(metadata);
      expect(xml).toContain('<ComicInfo');
      expect(xml).toContain('<Series>Leaping Newt-Man</Series>');
      expect(xml).toContain('<Number>1</Number>');
      expect(xml).toContain('<Publisher>Marvel</Publisher>');
      expect(xml).toContain('<Year>1963</Year>');
      expect(xml).toContain('<Writer>Stan Lee</Writer>');
    });

    it('should return null if metadata object is empty or has no valid tags', () => {
      expect(buildComicInfoXml({})).toBeNull();
      expect(buildComicInfoXml({ InvalidTag: 'value' })).toBeNull();
    });

    it('should preserve Title when options.preserveTitle is true even if matching series', () => {
      const xml = buildComicInfoXml({
        Title: 'Nightward #45',
        Series: 'Nightward',
        Number: '45',
        Publisher: 'DC Comics'
      }, { preserveTitle: true });
      expect(xml).toContain('<Title>Nightward #45</Title>');
      expect(xml).toContain('<Series>Nightward</Series>');
    });

    it('should preserve Title when options.preserveTitle is true even for standalone volume labels (e.g. Mammal and vol 1)', () => {
      const xml = buildComicInfoXml({
        Title: 'vol 1',
        Series: 'Mammal',
        Number: '1',
        Publisher: 'DC Comics'
      }, { preserveTitle: true });
      expect(xml).toContain('<Title>vol 1</Title>');
      expect(xml).toContain('<Series>Mammal</Series>');
    });
  });

  describe('getComicInfoFromArchive', () => {
    it('should prioritize reading adjacent .ComicInfo.xml sidecar if it exists', async () => {
      const comicPath = path.join(tempDir, 'newt-man_1.cbz');
      const sidecarPath = path.join(tempDir, 'newt-man_1.ComicInfo.xml');

      // Create a dummy zip file (with nothing inside)
      await createRealCbzFile(comicPath, null);

      // Create the sidecar file adjacent to it
      const sidecarXml = buildComicInfoXml({ Series: 'Leaping Newt-Man (Sidecar)', Number: '1' });
      fs.writeFileSync(sidecarPath, sidecarXml, 'utf-8');

      // Read metadata using the real service
      const metadata = await getComicInfoFromArchive(comicPath);

      expect(metadata.Series).toBe('Leaping Newt-Man (Sidecar)');
      expect(metadata.Number).toBe('1');
    });

    it('should fall back to reading inside archive if sidecar does not exist', async () => {
      const comicPath = path.join(tempDir, 'newt-man_1.cbz');

      // Create a real ZIP archive with internal ComicInfo.xml
      const internalXml = buildComicInfoXml({ Series: 'Newt-Man (Zip Internal)', Number: '2' });
      await createRealCbzFile(comicPath, internalXml);

      // Read metadata using the real service (no sidecar exists on disk)
      const metadata = await getComicInfoFromArchive(comicPath);

      expect(metadata.Series).toBe('Newt-Man (Zip Internal)');
      expect(metadata.Number).toBe('2');
    });

    it('should return empty object if neither sidecar nor internal XML exist', async () => {
      const comicPath = path.join(tempDir, 'newt-man_1.cbz');

      // Create a real ZIP file with no XML
      await createRealCbzFile(comicPath, null);

      const metadata = await getComicInfoFromArchive(comicPath);
      expect(metadata).toEqual({});
    });
  });

  describe('saveMetadataToComic', () => {
    it('should write to adjacent .ComicInfo.xml when in sidecar mode', async () => {
      getMetadataStorage.mockReturnValue('sidecar');
      
      const comicPath = path.join(tempDir, 'newt-man_1.cbz');
      const sidecarPath = path.join(tempDir, 'newt-man_1.ComicInfo.xml');

      // Create CBZ file
      await createRealCbzFile(comicPath, null);

      const metadata = { Series: 'Leaping Newt-Man', Number: '1' };

      // Save metadata
      await saveMetadataToComic(comicPath, metadata);

      // Verify sidecar file was written to disk
      expect(fs.existsSync(sidecarPath)).toBe(true);

      const writtenXml = fs.readFileSync(sidecarPath, 'utf-8');
      expect(writtenXml).toContain('<Series>Leaping Newt-Man</Series>');
      expect(writtenXml).toContain('<Number>1</Number>');
    });

    it('should skip disk writes entirely in db-only mode', async () => {
      getMetadataStorage.mockReturnValue('db');

      const comicPath = path.join(tempDir, 'newt-man_1.cbz');
      const sidecarPath = path.join(tempDir, 'newt-man_1.ComicInfo.xml');

      await createRealCbzFile(comicPath, null);

      const metadata = { Series: 'Leaping Newt-Man' };
      await saveMetadataToComic(comicPath, metadata);

      // Verify sidecar file does not exist
      expect(fs.existsSync(sidecarPath)).toBe(false);

      // Verify zip file wasn't altered to include ComicInfo.xml
      const parsed = await getComicInfoFromArchive(comicPath);
      expect(parsed).toEqual({});
    });

    it('should write to internal archive when in archive mode and file is CBZ', async () => {
      getMetadataStorage.mockReturnValue('archive');

      const comicPath = path.join(tempDir, 'newt-man_1.cbz');

      // Create a real ZIP archive with no XML
      await createRealCbzFile(comicPath, null);

      const metadata = { Series: 'Leaping Newt-Man Internal', Number: '10' };

      // Save metadata (re-packs the zip archive on disk)
      await saveMetadataToComic(comicPath, metadata);

      // Verify that the metadata was written inside the archive by reading it back
      const parsed = await getComicInfoFromArchive(comicPath);
      expect(parsed.Series).toBe('Leaping Newt-Man Internal');
      expect(parsed.Number).toBe('10');
    });

    it('should skip zip writing for CBR files in archive mode', async () => {
      getMetadataStorage.mockReturnValue('archive');

      // CBR file extension
      const comicPath = path.join(tempDir, 'newt-man_1.cbr');

      // Create a dummy file on disk
      fs.writeFileSync(comicPath, 'dummy-cbr-data');

      const metadata = { Series: 'Leaping Newt-Man CBR' };

      // This should return without error and not touch the file
      await saveMetadataToComic(comicPath, metadata);

      const content = fs.readFileSync(comicPath, 'utf-8');
      expect(content).toBe('dummy-cbr-data');
    });

    it('writes and updates ComicInfo.xml using native zip without placing -- before the archive path', async () => {
      const comicPath = path.join(tempDir, '-dash-test.cbz');
      await createRealCbzFile(comicPath, '<ComicInfo><Series>Old</Series></ComicInfo>');

      await writeComicInfoNative(comicPath, '<ComicInfo><Series>New</Series><Number>2</Number></ComicInfo>');
      const parsed = await getComicInfoFromArchive(comicPath);
      expect(parsed.Series).toBe('New');
      expect(parsed.Number).toBe('2');
    });

    it('should skip save if metadata object is empty', async () => {
      getMetadataStorage.mockReturnValue('sidecar');
      const comicPath = path.join(tempDir, 'newt-man_empty.cbz');
      await createRealCbzFile(comicPath, null);

      const { getLogs } = require('../../../server/logger');
      const beforeCount = getLogs().length;

      await saveMetadataToComic(comicPath, {});

      // Verify sidecar file does not exist
      const sidecarPath = path.join(tempDir, 'newt-man_empty.ComicInfo.xml');
      expect(fs.existsSync(sidecarPath)).toBe(false);

      const logsAfter = getLogs().slice(beforeCount);
      const hasLog = logsAfter.some(l => l.level === 'INFO' && l.category === 'META' && l.message.includes('No valid metadata'));
      expect(hasLog).toBe(true);
    });

    it('should log an error if save fails due to invalid/read-only path', async () => {
      getMetadataStorage.mockReturnValue('sidecar');
      // Using an invalid directory path to trigger write error
      const comicPath = '/invalid-dir-123/newt-man_1.cbz';

      const { getLogs } = require('../../../server/logger');
      const beforeCount = getLogs().length;

      await saveMetadataToComic(comicPath, { Series: 'Newt-Man' });

      const logsAfter = getLogs().slice(beforeCount);
      const hasLog = logsAfter.some(l => l.level === 'ERROR' && l.category === 'META' && l.message.includes('ComicInfo write-back failed'));
      expect(hasLog).toBe(true);
    });
  });

  describe('resolveCreatorRoles', () => {
    it('should prune artists from writers when they appear in both (e.g., Bo Temple)', () => {
      const meta = {
        Writer: 'Jonas Tilman IV, Bo Temple',
        Penciller: 'Bo Temple'
      };
      resolveCreatorRoles(meta);
      expect(meta.Writer).toBe('Jonas Tilman IV');
      expect(meta.Penciller).toBe('Bo Temple');
    });

    it('should extract artist from summary/description when missing (e.g., Milo Simms)', () => {
      const meta = {
        Writer: 'Jonas Tilman IV, Milo Simms, Livia Cadorna',
        Summary: 'Multiple Eisner Award-winning writer JONAS TILMAN IV and Eisner Award-nominated artist MILO SIMMS test the limit, while fan-favorite artist LIVIA CADORNA joins.'
      };
      resolveCreatorRoles(meta);
      expect(meta.Writer).toBe('Jonas Tilman IV');
      expect(meta.Penciller).toBe('Milo Simms, Livia Cadorna');
    });

    it('should disambiguate using seriesArtists known from other issues', () => {
      const meta = {
        Writer: 'Jonas Tilman IV, Milo Simms'
      };
      resolveCreatorRoles(meta, ['Milo Simms']);
      expect(meta.Writer).toBe('Jonas Tilman IV');
      expect(meta.Penciller).toBe('Milo Simms');
    });
  });

  describe('cleanFormatAndEdition', () => {
    it('should strip TPB, HC, Hardcover, Softcover, Graphic Novel tags', () => {
      expect(cleanFormatAndEdition('Nightward - TPB')).toBe('Nightward');
      expect(cleanFormatAndEdition('Do a Moonleap [HC]')).toBe('Do a Moonleap');
      expect(cleanFormatAndEdition('Vela Vol. 1 Graphic Novel')).toBe('Vela Vol. 1');
      expect(cleanFormatAndEdition('Powers (Hardcover)')).toBe('Powers');
      expect(cleanFormatAndEdition('Nightward: Softcover Edition')).toBe('Nightward');
      expect(cleanFormatAndEdition('Thorgal (Trade Paperback)')).toBe('Thorgal');
    });
  });

  describe('splitVolumeSeriesAndTitle', () => {
    it('should extract volume numbers and series name', () => {
      const res = splitVolumeSeriesAndTitle('Nightward Vol. 1', '');
      expect(res.series).toBe('Nightward');
      expect(res.volume).toBe('1');
      expect(res.number).toBe('1');
    });

    it('should strip issue numbers like #1 or 01 from series', () => {
      const res1 = splitVolumeSeriesAndTitle('Nightward #1', '');
      expect(res1.series).toBe('Nightward');
      expect(res1.number).toBe('1');

      const res2 = splitVolumeSeriesAndTitle('Do a Moonleap 01', '');
      expect(res2.series).toBe('Do a Moonleap');
      expect(res2.number).toBe('1');

      const res3 = splitVolumeSeriesAndTitle('Newt-Man #03', '');
      expect(res3.series).toBe('Newt-Man');
      expect(res3.number).toBe('3');
    });
  });

  describe('isTitleSameAsSeries', () => {
    it('should return true for identical series and title', () => {
      expect(isTitleSameAsSeries('Nightward', 'Nightward')).toBe(true);
    });

    it('should return true for series + issue number in title', () => {
      expect(isTitleSameAsSeries('Nightward #1', 'Nightward')).toBe(true);
      expect(isTitleSameAsSeries('Nightward 01', 'Nightward')).toBe(true);
    });

    it('should return true for generic issue or volume titles like #1 or 01', () => {
      expect(isTitleSameAsSeries('#1', 'Nightward')).toBe(true);
      expect(isTitleSameAsSeries('Issue 1', 'Nightward')).toBe(true);
      expect(isTitleSameAsSeries('01', 'Nightward')).toBe(true);
      expect(isTitleSameAsSeries('1', 'Nightward')).toBe(true);
    });

    it('should return false for distinct issue titles', () => {
      expect(isTitleSameAsSeries('The Council of Crows', 'Nightward')).toBe(false);
      expect(isTitleSameAsSeries('Vol. 1: The Council of Crows', 'Nightward')).toBe(false);
    });
  });

  describe('sanitizeMetadata', () => {
    it('should clean format tags, strip series numbers, and blank redundant title', () => {
      const meta = {
        Series: 'Nightward #1 - TPB',
        Title: 'Nightward #1',
        Number: ''
      };
      sanitizeMetadata(meta);
      expect(meta.Series).toBe('Nightward');
      expect(meta.Title).toBe('');
      expect(meta.Number).toBe('1');
    });

    it('should extract issue number from Title if number is missing and clear redundant title', () => {
      const meta = {
        Series: 'Nightward',
        Title: '01',
        Number: ''
      };
      sanitizeMetadata(meta);
      expect(meta.Series).toBe('Nightward');
      expect(meta.Title).toBe('');
      expect(meta.Number).toBe('1');
    });

    it('should retain non-redundant title', () => {
      const meta = {
        Series: 'Nightward #1 [HC]',
        Title: 'The Council of Crows',
        Number: ''
      };
      sanitizeMetadata(meta);
      expect(meta.Series).toBe('Nightward');
      expect(meta.Title).toBe('The Council of Crows');
      expect(meta.Number).toBe('1');
    });
  });
});
