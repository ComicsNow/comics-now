/**
 * Comics Now! - Client-Side Archive Extractor
 *
 * Unified browser archive reader supporting CBZ (via JSZip) and native CBR
 * (via node-unrar-js WebAssembly) for offline and local device reading.
 */

import { createExtractorFromData } from 'node-unrar-js';
import { ZipReader, BlobReader, BlobWriter } from '@zip.js/zip.js';
import { state, global as canonicalGlobal } from '../globals.js';
import { openPdfClientArchive } from './pdf-client-extractor.js';
import { openEpubClientArchive } from './epub-client-extractor.js';

const global = typeof canonicalGlobal !== 'undefined' ? canonicalGlobal : state;

let wasmBinaryPromise = null;

function getImageMimeType(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

async function getUnrarWasmBinary() {
  if (!wasmBinaryPromise) {
    wasmBinaryPromise = fetch('./unrar.wasm')
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Failed to load unrar.wasm: ${res.status}`);
        }
        return res.arrayBuffer();
      })
      .catch((err) => {
        wasmBinaryPromise = null;
        throw err;
      });
  }
  return wasmBinaryPromise;
}

function isBlobLike(data) {
  if (typeof Blob !== 'undefined' && data instanceof Blob) return true;
  return Boolean(
    data &&
    typeof data.slice === 'function' &&
    typeof data.arrayBuffer === 'function' &&
    !(data instanceof ArrayBuffer) &&
    !ArrayBuffer.isView(data)
  );
}

async function readBlobHeader(blob) {
  const slice = blob.slice(0, 4);
  if (typeof slice.arrayBuffer === 'function') {
    return await slice.arrayBuffer();
  }
  if (typeof FileReader !== 'undefined') {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('Failed to read blob header'));
      reader.readAsArrayBuffer(slice);
    });
  }
  return new ArrayBuffer(0);
}

async function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  }
  if (data && typeof data.arrayBuffer === 'function') {
    return await data.arrayBuffer();
  }
  throw new Error('Unsupported archive data type');
}

/**
 * Detect whether an archive buffer is CBR (RAR) or CBZ (ZIP) by magic bytes,
 * falling back to filename extension.
 */
export function detectArchiveType(arrayBuffer, filename = '') {
  const name = String(filename || '');
  if (arrayBuffer && arrayBuffer.byteLength >= 4) {
    const bytes = new Uint8Array(arrayBuffer.slice(0, 4));
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      return 'pdf';
    }
    if (bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21) {
      return 'cbr';
    }
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      return /\.epub$/i.test(name) ? 'epub' : 'cbz';
    }
  }
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.epub$/i.test(name)) return 'epub';
  if (/\.cbr$/i.test(name)) return 'cbr';
  return 'cbz';
}

/**
 * Open a CBZ or CBR archive in memory and expose a uniform entry listing and
 * single-entry Blob extraction API.
 */
export async function openClientArchive(data, filename = '') {
  const blobInput = isBlobLike(data);
  const effectiveFilename = filename || (blobInput && data.name) || '';
  let arrayBuffer = null;
  let type;

  if (blobInput) {
    const headerBuffer = await readBlobHeader(data);
    type = detectArchiveType(headerBuffer, effectiveFilename);
  } else {
    arrayBuffer = await toArrayBuffer(data);
    type = detectArchiveType(arrayBuffer, effectiveFilename);
  }

  if (type === 'pdf') {
    const pdfBuffer = arrayBuffer || await toArrayBuffer(data);
    return openPdfClientArchive(pdfBuffer);
  }

  const JSZipCtor = (global && global.JSZip) || (typeof window !== 'undefined' ? window.JSZip : null);
  if (type === 'epub') {
    return openEpubClientArchive(blobInput ? data : arrayBuffer, JSZipCtor);
  }

  if (type === 'cbr') {
    const rarBuffer = arrayBuffer || await toArrayBuffer(data);
    const createExtractor = typeof createExtractorFromData === 'function'
      ? createExtractorFromData
      : (typeof window !== 'undefined' ? window.createExtractorFromData : null);
    if (typeof createExtractor !== 'function') {
      throw new Error('RAR extractor is not available');
    }

    const wasmBinary = await getUnrarWasmBinary();
    const extractor = await createExtractor({ data: rarBuffer, wasmBinary });
    const arcList = extractor.getFileList();
    const entryNames = [];
    for (const header of arcList.fileHeaders) {
      if (header && (!header.flags || !header.flags.directory)) {
        entryNames.push(header.name);
      }
    }

    const extractRarBlob = async (entryName) => {
      const extracted = extractor.extract({ files: [entryName] });
      const files = extracted && extracted.files ? Array.from(extracted.files) : [];
      const file = files.find((f) => f && f.fileHeader && f.fileHeader.name === entryName) || files[0];
      if (!file || !file.extraction) {
        throw new Error(`Entry not found in CBR: ${entryName}`);
      }
      return new Blob([file.extraction], { type: getImageMimeType(entryName) });
    };

    return {
      type: 'cbr',
      extractor,
      listEntries: () => entryNames.slice(),
      extractEntryBlob: extractRarBlob,
      getPageBlob: extractRarBlob,
      close: () => {}
    };
  }

  if (blobInput) {
    const ZipReaderCtor = typeof ZipReader !== 'undefined' ? ZipReader : (global?.ZipReader || (typeof window !== 'undefined' ? window.ZipReader : null));
    const BlobReaderCtor = typeof BlobReader !== 'undefined' ? BlobReader : (global?.BlobReader || (typeof window !== 'undefined' ? window.BlobReader : null));
    const BlobWriterCtor = typeof BlobWriter !== 'undefined' ? BlobWriter : (global?.BlobWriter || (typeof window !== 'undefined' ? window.BlobWriter : null));
    if (!ZipReaderCtor || !BlobReaderCtor || !BlobWriterCtor) {
      throw new Error('zip.js reader is not available');
    }

    const reader = new ZipReaderCtor(new BlobReaderCtor(data));
    const entries = await reader.getEntries();
    const entryMap = new Map();
    const entryNames = [];
    for (const entry of entries) {
      if (entry && !entry.directory) {
        entryMap.set(entry.filename, entry);
        entryNames.push(entry.filename);
      }
    }

    const extractLazyZipBlob = async (entryName) => {
      const entry = entryMap.get(entryName);
      if (!entry) {
        throw new Error(`Entry not found in CBZ: ${entryName}`);
      }
      return await entry.getData(new BlobWriterCtor(getImageMimeType(entryName)));
    };

    return {
      type: 'cbz',
      reader,
      listEntries: () => entryNames.slice(),
      extractEntryBlob: extractLazyZipBlob,
      getPageBlob: extractLazyZipBlob,
      close: async () => {
        if (typeof reader.close === 'function') {
          await reader.close();
        }
      }
    };
  }

  if (!JSZipCtor) {
    throw new Error('JSZip not found');
  }

  const zip = await new JSZipCtor().loadAsync(arrayBuffer);
  const extractZipBlob = async (entryName) => {
    const pageFile = zip.file(entryName);
    if (!pageFile) {
      throw new Error(`Entry not found in CBZ: ${entryName}`);
    }
    return await pageFile.async('blob');
  };

  return {
    type: 'cbz',
    zip,
    listEntries: () => Object.keys(zip.files).filter((name) => zip.files[name] && !zip.files[name].dir),
    extractEntryBlob: extractZipBlob,
    getPageBlob: extractZipBlob,
    close: () => {}
  };
}

if (typeof state !== 'undefined') {
  state.detectArchiveType = detectArchiveType;
  state.openClientArchive = openClientArchive;
}

if (typeof window !== 'undefined') {
  window.detectArchiveType = detectArchiveType;
  window.openClientArchive = openClientArchive;
}
