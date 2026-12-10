/**
 * Comics Now! - Device Identity & Fingerprinting
 *
 * Device name generation, hardware fingerprinting, and ignored sync point tracking.
 */

import { debugLog } from '../globals.js';

export function loadIgnoredSyncPoints() {
  try {
    const stored = localStorage.getItem('comicsNow_ignoredSyncPoints');
    return stored ? JSON.parse(stored) : {};
  } catch (error) {
    return {};
  }
}

export function saveIgnoredSyncPoints(ignoredSyncPoints) {
  try {
    localStorage.setItem('comicsNow_ignoredSyncPoints', JSON.stringify(ignoredSyncPoints));
  } catch (error) {}
}

export function markSyncPointAsIgnored(comicId, timestamp, page, deviceId, ignoredSyncPoints) {
  if (!comicId) return;
  const store = ignoredSyncPoints || loadIgnoredSyncPoints();
  store[comicId] = {
    timestamp: timestamp,
    page: page,
    deviceId: deviceId,
    ignoredAt: Date.now()
  };
  saveIgnoredSyncPoints(store);
  debugLog('SYNC', `Marked sync point as ignored for comic ${comicId}:`, store[comicId]);
}

export function clearIgnoredSyncPoint(comicId, ignoredSyncPoints) {
  if (!comicId) return;
  const store = ignoredSyncPoints || loadIgnoredSyncPoints();
  if (store[comicId]) {
    delete store[comicId];
    saveIgnoredSyncPoints(store);
    debugLog('SYNC', `Cleared ignored sync point for comic ${comicId}`);
  }
}

export function isSyncPointIgnored(comicId, timestamp, page, deviceId, ignoredSyncPoints) {
  const store = ignoredSyncPoints || loadIgnoredSyncPoints();
  const ignored = store[comicId];
  if (!ignored) return false;

  const isSameSync = ignored.timestamp === timestamp &&
                     ignored.page === page &&
                     ignored.deviceId === deviceId;

  if (isSameSync) {
    debugLog('SYNC', `Sync point already ignored for comic ${comicId}`);
    return true;
  }

  clearIgnoredSyncPoint(comicId, store);
  return false;
}

function createInstallFingerprint() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function generateFingerprint() {
  const storageKey = 'comicsNow_deviceFingerprint';
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(storageKey);
      if (existing) {
        return existing;
      }
    }
  } catch (_) {}

  const fingerprint = createInstallFingerprint();

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(storageKey, fingerprint);
    }
  } catch (_) {}

  return fingerprint;
}

export function getDeviceInfo() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const scr = typeof screen !== 'undefined' ? screen : {};
  const userAgent = nav.userAgent || '';
  const platform = nav.platform || '';

  if (/iPhone/.test(userAgent)) {
    return { name: 'iPhone', os: 'iOS', type: 'mobile' };
  }
  if (/iPad/.test(userAgent)) {
    return { name: 'iPad', os: 'iPadOS', type: 'tablet' };
  }
  if (/Android/.test(userAgent)) {
    const isTablet = /Tablet|tablet/.test(userAgent) || ((scr.width || 0) >= 768 && (scr.height || 0) >= 1024);
    return {
      name: isTablet ? 'Android Tablet' : 'Android Phone',
      os: 'Android',
      type: isTablet ? 'tablet' : 'mobile'
    };
  }

  if (platform.includes('Win') || userAgent.includes('Windows')) {
    return { name: 'PC', os: 'Windows', type: 'desktop' };
  }
  if (platform.includes('Mac') || userAgent.includes('Macintosh')) {
    return { name: 'Mac', os: 'macOS', type: 'desktop' };
  }
  if (platform.includes('Linux') || userAgent.includes('Linux')) {
    return { name: 'PC', os: 'Linux', type: 'desktop' };
  }

  return { name: platform || 'Unknown Device', os: 'Unknown OS', type: 'unknown' };
}

export function getBrowserInfo() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const userAgent = nav.userAgent || '';

  if (userAgent.includes('Edg/')) return { name: 'Edge' };
  if (userAgent.includes('Chrome/') && !userAgent.includes('Edg/')) return { name: 'Chrome' };
  if (userAgent.includes('Firefox/')) return { name: 'Firefox' };
  if (userAgent.includes('Safari/') && !userAgent.includes('Chrome/')) return { name: 'Safari' };
  if (userAgent.includes('Opera/') || userAgent.includes('OPR/')) return { name: 'Opera' };

  return { name: 'Browser' };
}

export function generateAutoDeviceName() {
  try {
    if (typeof localStorage !== 'undefined') {
      const customName = localStorage.getItem('comicsNow_deviceName');
      if (customName && customName.trim()) {
        return customName.trim();
      }
    }
  } catch (_) {}

  const deviceInfo = getDeviceInfo();
  const browserInfo = getBrowserInfo();

  const deviceName = deviceInfo.name || 'Unknown Device';
  const browser = browserInfo.name;
  const os = deviceInfo.os || 'Unknown OS';

  if (deviceInfo.type === 'mobile' || deviceInfo.type === 'tablet') {
    return `${deviceName} (${os}) - ${browser}`;
  } else {
    return `${os} - ${browser}`;
  }
}

export async function renameDeviceOnServer(deviceId, newName, apiBaseUrl = '') {
  if (!deviceId) {
    return { ok: false, reason: 'no-device', error: 'No registered device' };
  }

  const trimmed = typeof newName === 'string' ? newName.trim() : '';
  if (!trimmed) {
    return { ok: false, error: 'Device name cannot be empty' };
  }
  if (trimmed.length > 64) {
    return { ok: false, error: 'Device name must be 64 characters or fewer' };
  }

  try {
    const response = await fetch(`${apiBaseUrl}/api/v1/device/${encodeURIComponent(deviceId)}/name`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: trimmed })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { ok: false, status: response.status, error: data.message || 'Failed to rename device', data };
    }

    const updatedName = data.deviceName || trimmed;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('comicsNow_deviceName', updatedName);
      }
    } catch (_) {}

    return { ok: true, deviceId, deviceName: updatedName, data };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
