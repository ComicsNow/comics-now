/**
 * Comics Now! - End of Comic Story Arc Continuity Prompt
 *
 * Checks reading order continuity and renders next-issue or gap prompt.
 */

import { state, escapeHtml } from '../globals.js';

export async function getNextComicInStoryArc(currentComic) {
  if (!currentComic) return null;
  if ((typeof navigator !== 'undefined' && navigator.onLine === false) || state?.isAppOnline?.() === false) {
    return null;
  }
  const series = currentComic.series || currentComic.metadata?.Series || null;
  const issueNum = currentComic.metadata?.Number || currentComic.name?.match(/#?(\d+)/)?.[1] || null;
  if (!series || !issueNum) return null;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller && typeof setTimeout === 'function'
    ? setTimeout(() => controller.abort(), 2000)
    : null;

  try {
    const baseUrl = (typeof state !== 'undefined' && state?.API_BASE_URL)
      || (typeof window !== 'undefined' && (window.API_BASE_URL || (typeof window.getBaseUrl === 'function' ? window.getBaseUrl() : '')))
      || '';
    const res = await fetch(
      `${baseUrl}/api/v1/story-arcs/continuity/lookup?series=${encodeURIComponent(series)}&issue=${encodeURIComponent(issueNum)}`,
      controller ? { signal: controller.signal } : undefined
    );
    if (res.ok) {
      const data = await res.json();
      if (data && data.ok && data.continuity) {
        return data.continuity;
      }
    }
  } catch (e) {
    console.warn('[StoryArcPrompt] Error querying continuity:', e);
  } finally {
    if (timeoutId !== null && typeof clearTimeout === 'function') clearTimeout(timeoutId);
  }
  return null;
}

export function renderStoryArcPrompt(nav, arcContinuity, onNavigate) {
  if (!nav) return;
  let arcBanner = document.getElementById('story-arc-end-prompt');

  if (!arcContinuity?.nextIssue) {
    if (arcBanner) arcBanner.classList.add('hidden');
    return;
  }

  const nextIss = arcContinuity.nextIssue;
  const arcTitle = arcContinuity.arcTitle || 'Story Arc';

  if (!arcBanner) {
    arcBanner = document.createElement('div');
    arcBanner.id = 'story-arc-end-prompt';
    arcBanner.className = 'w-full mb-3 p-3 rounded-xl bg-amber-950/80 border border-amber-500/50 text-xs text-amber-200 flex items-center justify-between shadow-lg';
    nav.insertBefore(arcBanner, nav.firstChild);
  }

  const safeTitle = escapeHtml(arcTitle);
  const safeSeries = escapeHtml(nextIss.seriesName);
  const safeIssueNum = escapeHtml(nextIss.issueNumber);

  arcBanner.classList.remove('hidden');
  if (nextIss.isOwned && nextIss.comicId) {
    arcBanner.innerHTML = `
      <span>⚡ <strong>Up Next in ${safeTitle}:</strong> ${safeSeries} #${safeIssueNum}</span>
      <button class="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs cursor-pointer shadow">Read Now →</button>
    `;
    arcBanner.querySelector('button')?.addEventListener('click', () => {
      if (typeof onNavigate === 'function') onNavigate(nextIss.comicId);
    });
  } else {
    arcBanner.innerHTML = `
      <span>⚠️ <strong>Next in ${safeTitle}:</strong> ${safeSeries} #${safeIssueNum} <em>(Missing from Library)</em></span>
      <span class="text-amber-400/80 text-[10px]">Continuity Gap</span>
    `;
  }
}
