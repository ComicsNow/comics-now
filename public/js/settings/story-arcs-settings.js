/**
 * Shared Story Arcs settings helpers.
 *
 * The live Story Arcs UI (scheduling, manual sync, status) lives in
 * story-arcs-tab.js; this module only provides the timestamp formatter shared
 * by the tab and the batch tagger panel.
 */

/**
 * Formats a Unix timestamp (seconds or milliseconds) or date string for display.
 * Python crawler reports lastSyncTime in Unix seconds; JS Date expects ms.
 */
export function formatLastSyncTimestamp(ts) {
  if (!ts) return 'Never';
  const numeric = typeof ts === 'number' ? ts : (typeof ts === 'string' && /^\d+(\.\d+)?$/.test(ts.trim()) ? Number(ts.trim()) : null);
  const ms = numeric !== null ? (numeric < 1e12 ? numeric * 1000 : numeric) : ts;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return 'Never';
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}
