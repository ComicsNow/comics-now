import { state } from '../globals.js';
import { appendLocalCtLogLine } from './logging.js';

function buildCover(source) {
  const box = document.createElement('div');
  box.className = 'w-full h-32 rounded border border-gray-700 bg-gray-950 flex items-center justify-center text-[10px] text-gray-500 uppercase text-center p-1';
  box.textContent = 'No Cover';
  if (!source.cover) return box;

  const image = document.createElement('img');
  image.src = source.cover;
  image.alt = `Cover from ${source.name}`;
  image.loading = 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.className = 'w-full h-auto rounded border border-gray-700 shadow-md object-cover';
  image.addEventListener('error', () => {
    box.textContent = 'Cover did not load';
    image.replaceWith(box);
  }, { once: true });
  return image;
}

function buildDetails(source) {
  const details = document.createElement('div');
  details.className = 'flex-1 min-w-0 text-xs text-gray-300 space-y-1';
  for (const [name, value] of Object.entries(source.details || {})) {
    const line = document.createElement('div');
    const label = document.createElement('span');
    label.className = 'text-gray-500';
    label.textContent = `${name}: `;
    line.append(label, value);
    details.append(line);
  }
  if (/^https?:\/\//.test(source.url || '')) {
    const link = document.createElement('a');
    link.href = source.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'text-blue-400 underline';
    link.textContent = 'Open source page';
    details.append(link);
  }
  return details;
}

async function sendChoice(match, panel, changedBox, onChanged) {
  const boxes = [...panel.querySelectorAll('.ct-source-check')];
  const used = boxes.flatMap((box, place) => (box.checked ? [place] : []));
  const applyButton = document.getElementById('ct-apply-btn');
  const radio = panel.closest('tr')?.querySelector('.ct-match-select');
  if (radio) radio.checked = true;
  for (const box of boxes) box.disabled = true;
  if (applyButton) applyButton.disabled = true;

  try {
    const res = await fetch(`${state.API_BASE_URL}/api/v1/tag-comics-now/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ choice: match.choice, used })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || 'The sources could not be changed');
    }
    await onChanged();
  } catch (error) {
    changedBox.checked = !changedBox.checked;
    appendLocalCtLogLine(`✗ ${error.message}`);
  } finally {
    for (const box of boxes) box.disabled = false;
    if (applyButton) applyButton.disabled = false;
  }
}

function buildPanel(match, onChanged) {
  const panel = document.createElement('div');
  panel.className = 'ct-source-choice mt-3';
  const heading = document.createElement('p');
  heading.className = 'text-xs text-gray-300 mb-2';
  heading.textContent = 'Which sources match your comic? Untick any that does not, and its details are left out.';
  const list = document.createElement('div');
  list.className = 'space-y-3';

  for (const source of match.sources) {
    const label = document.createElement('label');
    label.className = 'block cursor-pointer rounded border border-gray-700 p-3';
    const row = document.createElement('span');
    row.className = 'flex items-center gap-2 mb-2 text-sm font-semibold text-white';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = source.used;
    box.className = 'ct-source-check w-5 h-5 shrink-0 cursor-pointer accent-blue-500';
    box.addEventListener('change', () => sendChoice(match, panel, box, onChanged));
    const name = document.createElement('span');
    name.className = 'break-all';
    name.textContent = source.name;
    row.append(box, name);
    const body = document.createElement('div');
    body.className = 'flex space-x-4';
    if (!source.used) body.classList.add('opacity-50');
    const cover = document.createElement('div');
    cover.className = 'shrink-0 w-24';
    cover.append(buildCover(source));
    body.append(cover, buildDetails(source));
    label.append(row, body);
    list.append(label);
  }
  panel.append(heading, list);
  return panel;
}

/** Add a cover and tick box for every source, under each match that combines several. */
export function renderMatchSources(matches, onChanged) {
  for (const radio of document.querySelectorAll('#ct-match-body .ct-match-select')) {
    const match = matches.find((one) => String(one.choice) === radio.dataset.choice);
    if (match?.sources?.length > 1) {
      radio.closest('tr').lastElementChild.append(buildPanel(match, onChanged));
    }
  }
}
