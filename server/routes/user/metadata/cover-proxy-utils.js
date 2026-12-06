/**
 * Cover Proxy Security & Streaming Helpers
 *
 * Enforces strict raster MIME allowlisting, sandboxed security response headers,
 * and bounded streaming reads to prevent SVG XSS and memory exhaustion.
 */

const ALLOWED_RASTER_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif'
]);

const MAX_COVER_BYTES = 10 * 1024 * 1024; // 10 MB hard cap

function normalizeAllowedRasterMime(contentTypeHeader) {
  if (!contentTypeHeader || typeof contentTypeHeader !== 'string') return null;
  const baseMime = contentTypeHeader.split(';')[0].trim().toLowerCase();
  return ALLOWED_RASTER_MIME_TYPES.has(baseMime) ? baseMime : null;
}

function setCoverSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
}

async function readResponseBufferWithCap(response, maxBytes = MAX_COVER_BYTES) {
  const contentLengthHeader = response?.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const parsedLength = parseInt(contentLengthHeader, 10);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      if (response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel().catch(() => {});
      }
      return null;
    }
  }

  if (response?.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        const bufChunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
        total += bufChunk.length;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return null;
        }
        chunks.push(bufChunk);
      }
      return Buffer.concat(chunks, total);
    } catch {
      await reader.cancel().catch(() => {});
      return null;
    }
  }

  if (typeof response?.arrayBuffer === 'function') {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) return null;
    return Buffer.from(ab);
  }

  return null;
}

module.exports = {
  ALLOWED_RASTER_MIME_TYPES,
  MAX_COVER_BYTES,
  normalizeAllowedRasterMime,
  setCoverSecurityHeaders,
  readResponseBufferWithCap
};
