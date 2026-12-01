/**
 * Live Gemini model discovery & fallback helper.
 * Queries Google's v1beta/models endpoint, caches available Flash/Flash-Lite
 * multimodal models, and identifies retryable model-level HTTP statuses.
 */

const FALLBACK_STATUS_CODES = new Set([400, 404, 429, 503]);
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;
const MODEL_LIST_TIMEOUT_MS = 8000;

let cachedModels = null;

function isRetryableModelStatus(status) {
  return FALLBACK_STATUS_CODES.has(Number(status));
}

function clearModelCache() {
  cachedModels = null;
}

/**
 * Filters raw v1beta/models entries to usable Flash / Flash-Lite multimodal models,
 * prioritizing Flash-Lite models first.
 */
function filterFlashModels(rawModels) {
  if (!Array.isArray(rawModels)) return [];

  const flashLite = [];
  const flashOther = [];
  const excludedTokens = ['nano', 'tts', 'embedding', 'aqa', 'imagen', 'veo', 'audio'];

  for (const m of rawModels) {
    if (!m || typeof m.name !== 'string') continue;
    const methods = m.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes('generateContent')) continue;

    const name = m.name.toLowerCase();
    const disp = (m.displayName || '').toLowerCase();
    const isFlash = name.includes('flash') || disp.includes('flash');
    if (!isFlash) continue;

    const hasExcluded = excludedTokens.some(tok => name.includes(tok) || disp.includes(tok));
    if (hasExcluded) continue;

    const id = m.name.replace(/^models\//, '').trim();
    if (!id) continue;

    const isLite = name.includes('flash-lite') || name.includes('flashlite') ||
      disp.includes('flash-lite') || disp.includes('flashlite');
    if (isLite) {
      flashLite.push(id);
    } else {
      flashOther.push(id);
    }
  }

  return [...new Set([...flashLite, ...flashOther])];
}

/**
 * Fetches and caches available Flash/Flash-Lite model IDs from v1beta/models.
 * Returns [] if the API key is missing or the discovery request fails.
 */
async function getAvailableFlashModels(apiKey, { fetchImpl = globalThis.fetch, forceRefresh = false } = {}) {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey || typeof fetchImpl !== 'function') return [];

  const now = Date.now();
  if (!forceRefresh && cachedModels && cachedModels.apiKey === cleanKey && now < cachedModels.expiresAt) {
    return cachedModels.models;
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MODEL_LIST_TIMEOUT_MS);

  try {
    const resp = await fetchImpl(url, { signal: controller.signal });
    if (!resp || !resp.ok) return [];
    const data = await resp.json();
    const models = filterFlashModels(data?.models);
    if (models.length > 0) {
      cachedModels = {
        apiKey: cleanKey,
        models,
        expiresAt: now + DEFAULT_CACHE_TTL_MS
      };
    }
    return models;
  } catch (_) {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  FALLBACK_STATUS_CODES,
  isRetryableModelStatus,
  filterFlashModels,
  getAvailableFlashModels,
  clearModelCache
};
