/**
 * Which reading list to follow at the end of a comic.
 *
 * A comic can be in several lists that lead to different comics. This module
 * looks those up, decides whether the reader has to choose, and draws the chooser.
 */

/**
 * @returns {Promise<Array|null>} One choice per list that continues, or null when the lookup failed.
 */
export async function fetchReadingListChoices(comicId, fetchJson) {
  try {
    const response = await fetchJson(`/api/v1/reading-lists/next/${encodeURIComponent(comicId)}`);
    if (!response?.ok) return null;
    const data = await response.json();
    return Array.isArray(data?.choices) ? data.choices : null;
  } catch (error) {
    console.warn('[End Nav] Reading list lookup failed:', error);
    return null;
  }
}

/**
 * @param {Array} choices
 * @param {string|null} currentListId - The list the comic was opened from
 * @returns {{choice: Object|null, options: Object, alternatives: Array}}
 *   `choice` can be opened directly; without one the reader picks from `alternatives`.
 */
export function pickReadingListChoice(choices, currentListId) {
  if (currentListId) {
    const choice = choices.find(c => c.listId === currentListId) || null;
    return {
      choice,
      options: choice ? listOptions(choice) : {},
      alternatives: choices.filter(c => c !== choice)
    };
  }

  const nextIds = new Set(choices.map(c => c.next.id));
  if (nextIds.size !== 1) return { choice: null, options: {}, alternatives: choices };

  // Several lists agreeing on the next comic are not a decision yet: stay
  // uncommitted so the reader is asked once they part ways.
  const [choice] = choices;
  return { choice, options: choices.length === 1 ? listOptions(choice) : {}, alternatives: [] };
}

function listOptions(choice) {
  return { readingListId: choice.listId, readingListName: choice.listName };
}

function findOrCreate(nav, role, tag, className) {
  let element = nav.querySelector(`[data-role="${role}"]`);
  if (!element) {
    element = document.createElement(tag);
    element.dataset.role = role;
    element.className = className;
    nav.appendChild(element);
  }
  return element;
}

function createChoiceButton(choice, title, onPick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.listId = choice.listId;
  button.className = 'w-full text-left p-3 rounded-lg bg-gray-700 hover:bg-gray-600 text-white cursor-pointer';

  const list = document.createElement('div');
  list.className = 'text-xs text-gray-300';
  list.textContent = `${choice.listName} · ${choice.position} of ${choice.total}`;

  const next = document.createElement('div');
  next.className = 'text-sm font-bold';
  next.textContent = `Next: ${title}`;

  button.append(list, next);
  button.addEventListener('click', () => onPick(choice, listOptions(choice)));
  return button;
}

/**
 * Draw the (closed) chooser and its "Other lists" link inside an end-of-comic panel.
 * @returns {Function} Opens or closes the chooser
 */
export function renderReadingListChooser(nav, { alternatives, showLink, getTitle, onPick }) {
  const link = findOrCreate(nav, 'change-list', 'button', 'hidden mt-3 text-xs text-gray-300 underline cursor-pointer');
  const chooser = findOrCreate(nav, 'list-chooser', 'div', 'hidden mt-3 space-y-2 max-h-60 overflow-y-auto');
  const toggle = () => {
    const closed = chooser.classList.toggle('hidden');
    link.setAttribute('aria-expanded', String(!closed));
    if (!closed) chooser.scrollIntoView?.({ block: 'nearest' });
  };

  link.type = 'button';
  link.textContent = 'Other reading lists';
  link.onclick = toggle;
  link.setAttribute('aria-expanded', 'false');
  link.classList.toggle('hidden', !showLink);

  chooser.classList.add('hidden');
  chooser.replaceChildren(...alternatives.map(c => createChoiceButton(c, getTitle(c.next), onPick)));
  return toggle;
}
