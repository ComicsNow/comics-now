/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createEpubExtractorSandbox(overrides = {}) {
  const sandbox = {
    window: {},
    console,
    Blob,
    Uint8Array,
    ArrayBuffer,
    DOMParser: window.DOMParser,
    ZipReader: overrides.ZipReader,
    BlobReader: overrides.BlobReader,
    BlobWriter: overrides.BlobWriter,
    TextWriter: overrides.TextWriter
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const fullPath = path.resolve(__dirname, '../../../../public/js/core/epub-client-extractor.js');
  const code = fs.readFileSync(fullPath, 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
    .replace(/export\s+async\s+function\s+/g, 'async function ')
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/export\s+const\s+/g, 'const ')
    .replace(/export\s+\{[\s\S]*?\};?/g, '');

  vm.runInContext(code, sandbox);
  return { sandbox };
}

describe('public/js/core/epub-client-extractor.js', () => {
  test('openEpubClientArchive lazily reads EPUB Blob via zip.js without calling blob.arrayBuffer()', async () => {
    const MockBlobWriter = jest.fn((mime) => ({ mime }));
    const MockTextWriter = jest.fn(() => ({ text: true }));
    const containerXml = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
    const opfXml = '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="p1" href="images/01.jpg" media-type="image/jpeg"/><item id="p2" href="images/02.png" media-type="image/png"/></manifest><spine><itemref idref="p1"/><itemref idref="p2"/></spine></package>';

    const entries = [
      {
        filename: 'META-INF/container.xml',
        directory: false,
        getData: jest.fn().mockResolvedValue(containerXml)
      },
      {
        filename: 'OEBPS/content.opf',
        directory: false,
        getData: jest.fn().mockResolvedValue(opfXml)
      },
      {
        filename: 'OEBPS/images/01.jpg',
        directory: false,
        getData: jest.fn().mockResolvedValue(new Blob(['img-1'], { type: 'image/jpeg' }))
      },
      {
        filename: 'OEBPS/images/02.png',
        directory: false,
        getData: jest.fn().mockResolvedValue(new Blob(['img-2'], { type: 'image/png' }))
      }
    ];

    const mockClose = jest.fn().mockResolvedValue(undefined);
    const MockZipReader = jest.fn(() => ({
      getEntries: jest.fn().mockResolvedValue(entries),
      close: mockClose
    }));
    const MockBlobReader = jest.fn((b) => ({ blob: b }));

    const { sandbox } = createEpubExtractorSandbox({
      ZipReader: MockZipReader,
      BlobReader: MockBlobReader,
      BlobWriter: MockBlobWriter,
      TextWriter: MockTextWriter
    });

    const epubBlob = new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])]);
    const fullArrayBufferSpy = jest.fn().mockRejectedValue(new Error('Should not read full EPUB'));
    epubBlob.arrayBuffer = fullArrayBufferSpy;

    const archive = await sandbox.openEpubClientArchive(epubBlob, null);
    expect(archive.type).toBe('epub');
    expect(fullArrayBufferSpy).not.toHaveBeenCalled();
    expect(MockBlobReader).toHaveBeenCalledWith(epubBlob);
    expect(archive.listEntries()).toEqual(['OEBPS/images/01.jpg', 'OEBPS/images/02.png']);

    const page1 = await archive.getPageBlob('OEBPS/images/01.jpg');
    expect(page1).toBeInstanceOf(Blob);
    expect(entries[2].getData).toHaveBeenCalledTimes(1);
    expect(entries[3].getData).not.toHaveBeenCalled();

    await archive.close();
    expect(mockClose).toHaveBeenCalledTimes(1);
  });
});
