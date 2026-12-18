const compression = require('compression');

/**
 * Decide whether a response may be compressed.
 * Event streams must reach the browser event by event, and Range replies must
 * keep their exact byte offsets, so both are always sent as they are. Comic
 * files and images are already compressed and are skipped by content type.
 */
function shouldCompress(req, res) {
  if (req.headers.range) return false;
  const contentType = String(res.getHeader('Content-Type') || '');
  if (contentType.includes('text/event-stream')) return false;
  return compression.filter(req, res);
}

function createCompression() {
  return compression({ filter: shouldCompress });
}

module.exports = { createCompression, shouldCompress };
