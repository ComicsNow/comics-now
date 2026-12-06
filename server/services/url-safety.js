const dns = require('dns').promises;
const net = require('net');

const MAX_FALLBACK_HTML_BYTES = 5 * 1024 * 1024; // 5 MB cap

function isPrivateOrReservedIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIP(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  const ip = rawIp.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateOrReservedIPv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (/^0+:0+:0+:0+:0+:0+:0+:[01]$/.test(ip)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(ip) || /^f[cd][0-9a-f]{2}:/.test(ip) || /^ff[0-9a-f]{2}:/.test(ip)) {
      return true;
    }
    const v4MappedMatch = ip.match(/^(?:::ffff:|(?:0{1,4}:){5}ffff:)(.+)$/i);
    if (v4MappedMatch) {
      const mapped = v4MappedMatch[1];
      if (net.isIPv4(mapped)) {
        return isPrivateOrReservedIPv4(mapped);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIPv4(v4);
        }
      }
      return true;
    }
    if (ip.startsWith('::') && net.isIPv4(ip.slice(2))) {
      return isPrivateOrReservedIPv4(ip.slice(2));
    }
    return false;
  }
  return false;
}

/**
 * Validates that candidate web URL does not target loopback, private LAN, or cloud metadata services.
 */
function isSafeWebUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = (parsed.hostname || '').toLowerCase();
    if (!hostname) return false;
    const bareHost = hostname.replace(/^\[|\]$/g, '');
    if (
      bareHost === 'localhost' ||
      bareHost.endsWith('.localhost') ||
      bareHost.endsWith('.local') ||
      bareHost.endsWith('.internal')
    ) {
      return false;
    }
    if (net.isIP(bareHost) !== 0 && isPrivateOrReservedIP(bareHost)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function assertSafeResolvedHost(url) {
  if (!isSafeWebUrl(url)) {
    throw new Error(`Invalid or restricted URL target: ${url}`);
  }
  const parsed = new URL(url.trim());
  const bareHost = (parsed.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost) !== 0) {
    if (isPrivateOrReservedIP(bareHost)) {
      throw new Error(`Restricted private or loopback IP target: ${bareHost}`);
    }
    return;
  }
  const records = await dns.lookup(bareHost, { all: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`Could not resolve host: ${bareHost}`);
  }
  for (const record of records) {
    if (isPrivateOrReservedIP(record.address)) {
      throw new Error(`Restricted private or loopback resolved IP (${record.address}) for ${bareHost}`);
    }
  }
}

async function readTextWithByteCap(res, maxBytes = MAX_FALLBACK_HTML_BYTES) {
  const cl = parseInt(res?.headers?.get?.('content-length') || '', 10);
  if (Number.isFinite(cl) && cl > maxBytes) {
    if (res.body && typeof res.body.cancel === 'function') await res.body.cancel().catch(() => {});
    throw new Error(`Response body exceeds size limit (${maxBytes} bytes)`);
  }
  if (res?.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
      total += buf.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Response body exceeds size limit (${maxBytes} bytes)`);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks, total).toString('utf8');
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error(`Response body exceeds size limit (${maxBytes} bytes)`);
  }
  return text;
}

module.exports = {
  MAX_FALLBACK_HTML_BYTES,
  isPrivateOrReservedIPv4,
  isPrivateOrReservedIP,
  isSafeWebUrl,
  assertSafeResolvedHost,
  readTextWithByteCap
};
