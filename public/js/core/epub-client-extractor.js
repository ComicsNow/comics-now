import { ZipReader, BlobReader, BlobWriter, TextWriter } from '@zip.js/zip.js';

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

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

function isImagePath(name) {
  return IMAGE_EXT_RE.test(String(name || ''));
}

function getImageMimeType(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

function dirnamePosix(p) {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(0, idx) : '';
}

function resolveRelativePosix(baseDir, href) {
  if (!href) return '';
  const clean = decodeURIComponent(String(href).split('#')[0].split('?')[0]);
  const parts = (baseDir ? `${baseDir}/${clean}` : clean).split('/');
  const stack = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') stack.pop();
    else stack.push(seg);
  }
  return stack.join('/');
}

async function resolveOrderedComicImages(allEntries, readText) {
  const entrySet = new Set(allEntries);
  const ordered = [];
  const seen = new Set();

  const pushIfImage = (entryName) => {
    if (entryName && entrySet.has(entryName) && isImagePath(entryName) && !seen.has(entryName)) {
      seen.add(entryName);
      ordered.push(entryName);
    }
  };

  let opfPath = null;
  if (entrySet.has('META-INF/container.xml') && typeof DOMParser !== 'undefined') {
    const xmlText = await readText('META-INF/container.xml');
    if (xmlText) {
      const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
      const rootfile = doc.querySelector('rootfile');
      opfPath = rootfile?.getAttribute('full-path') || null;
    }
  }
  if (!opfPath || !entrySet.has(opfPath)) {
    opfPath = allEntries.find((n) => n.toLowerCase().endsWith('.opf')) || null;
  }

  if (opfPath && entrySet.has(opfPath) && typeof DOMParser !== 'undefined') {
    const opfDir = dirnamePosix(opfPath);
    const opfText = await readText(opfPath);
    const opfDoc = new DOMParser().parseFromString(opfText, 'application/xml');
    const manifestMap = new Map();

    opfDoc.querySelectorAll('manifest > item').forEach((item) => {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      if (id && href) {
        manifestMap.set(id, {
          href: resolveRelativePosix(opfDir, href),
          mediaType: String(item.getAttribute('media-type') || '').toLowerCase(),
          properties: String(item.getAttribute('properties') || '').toLowerCase().split(/\s+/)
        });
      }
    });

    opfDoc.querySelectorAll('metadata > meta').forEach((m) => {
      if (m.getAttribute('name') === 'cover') {
        const ref = manifestMap.get(m.getAttribute('content'));
        if (ref) pushIfImage(ref.href);
      }
    });
    for (const item of manifestMap.values()) {
      if (item.properties.includes('cover-image')) {
        pushIfImage(item.href);
      }
    }

    const spineRefs = Array.from(opfDoc.querySelectorAll('spine > itemref'))
      .map((r) => r.getAttribute('idref'))
      .filter(Boolean);

    for (const idref of spineRefs) {
      const item = manifestMap.get(idref);
      if (!item || !entrySet.has(item.href)) continue;
      if (isImagePath(item.href) || item.mediaType.startsWith('image/')) {
        pushIfImage(item.href);
        continue;
      }
      if (item.mediaType.includes('html') || /\.(xhtml|html|htm|svg)$/i.test(item.href)) {
        const html = await readText(item.href);
        const htmlDoc = new DOMParser().parseFromString(html, 'text/html');
        const itemDir = dirnamePosix(item.href);
        htmlDoc.querySelectorAll('img, image').forEach((el) => {
          const src = el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('xlink:href');
          if (src) pushIfImage(resolveRelativePosix(itemDir, src));
        });
      }
    }
  }

  if (ordered.length === 0) {
    const fallback = allEntries
      .filter((n) => isImagePath(n) && !n.split(/[\\/]/).some((p) => p.startsWith('.') || p === '__MACOSX'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    for (const name of fallback) pushIfImage(name);
  }

  if (ordered.length === 0) {
    throw new Error('No comic images found in EPUB');
  }
  return ordered;
}

export async function openEpubClientArchive(data, JSZipCtor) {
  if (isBlobLike(data)) {
    const ZipReaderCtor = typeof ZipReader !== 'undefined' ? ZipReader : (typeof window !== 'undefined' ? window.ZipReader : null);
    const BlobReaderCtor = typeof BlobReader !== 'undefined' ? BlobReader : (typeof window !== 'undefined' ? window.BlobReader : null);
    const BlobWriterCtor = typeof BlobWriter !== 'undefined' ? BlobWriter : (typeof window !== 'undefined' ? window.BlobWriter : null);
    const TextWriterCtor = typeof TextWriter !== 'undefined' ? TextWriter : (typeof window !== 'undefined' ? window.TextWriter : null);
    if (!ZipReaderCtor || !BlobReaderCtor || !BlobWriterCtor || !TextWriterCtor) {
      throw new Error('zip.js reader is not available');
    }

    const reader = new ZipReaderCtor(new BlobReaderCtor(data));
    const entries = await reader.getEntries();
    const entryMap = new Map();
    for (const entry of entries) {
      if (entry && !entry.directory) {
        entryMap.set(entry.filename, entry);
      }
    }
    const allEntries = Array.from(entryMap.keys());
    const readText = async (name) => {
      const entry = entryMap.get(name);
      return entry ? await entry.getData(new TextWriterCtor()) : null;
    };
    const pages = await resolveOrderedComicImages(allEntries, readText);

    const extractEntryBlob = async (entryName) => {
      const entry = entryMap.get(entryName);
      if (!entry) {
        throw new Error(`Entry not found in EPUB: ${entryName}`);
      }
      const rawBlob = await entry.getData(new BlobWriterCtor(getImageMimeType(entryName)));
      if (rawBlob && rawBlob.type) return rawBlob;
      return new Blob([rawBlob], { type: getImageMimeType(entryName) });
    };

    return {
      type: 'epub',
      reader,
      listEntries: () => pages.slice(),
      getCoverEntryName: () => pages[0] || null,
      extractEntryBlob,
      getPageBlob: extractEntryBlob,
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
  const zip = await new JSZipCtor().loadAsync(data);
  const allEntries = Object.keys(zip.files).filter((name) => zip.files[name] && !zip.files[name].dir);
  const readText = async (name) => {
    const file = zip.file(name);
    return file ? await file.async('text') : null;
  };
  const pages = await resolveOrderedComicImages(allEntries, readText);

  const extractEntryBlob = async (entryName) => {
    const pageFile = zip.file(entryName);
    if (!pageFile) {
      throw new Error(`Entry not found in EPUB: ${entryName}`);
    }
    const rawBlob = await pageFile.async('blob');
    if (rawBlob && rawBlob.type) return rawBlob;
    return new Blob([rawBlob], { type: getImageMimeType(entryName) });
  };

  return {
    type: 'epub',
    zip,
    listEntries: () => pages.slice(),
    getCoverEntryName: () => pages[0] || null,
    extractEntryBlob,
    getPageBlob: extractEntryBlob,
    close: () => {}
  };
}
