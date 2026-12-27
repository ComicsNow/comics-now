/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('End of Comic Navigation & Side-by-Side Reading List / Series', () => {
  let sandbox;
  let dom;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="end-of-comic-navigation" class="hidden">
        <div id="end-nav-buttons">
          <button id="next-in-series-btn" class="hidden"></button>
          <button id="next-in-reading-list-btn" class="hidden"></button>
        </div>
      </div>
      <div id="fullscreen-end-of-comic-navigation" class="hidden">
        <div id="fullscreen-end-nav-buttons">
          <button id="fullscreen-next-in-series-btn" class="hidden"></button>
          <button id="fullscreen-next-in-reading-list-btn" class="hidden"></button>
        </div>
      </div>
    `;

    const state = {
      currentPageIndex: 9,
      getPageCounterTotal: () => 10,
      currentComic: { id: 'c1', series: 'Test Series', publisher: 'Image', rootFolder: '/comics' },
      viewerReturnContext: {},
      library: {
        '/comics': {
          publishers: {
            'Image': {
              series: {
                'Test Series': [
                  { id: 'c1', series: 'Test Series' },
                  { id: 'c2', series: 'Test Series' }
                ]
              }
            }
          }
        }
      },
      getSeriesComics: jest.fn().mockResolvedValue([
        { id: 'c1', series: 'Test Series' },
        { id: 'c2', series: 'Test Series' }
      ]),
      getComicById: jest.fn(id => ({ id, name: `Comic ${id}` })),
      openComicViewer: jest.fn(),
      ReadingLists: {
        getReadingLists: jest.fn(),
        getReadingListDetails: jest.fn()
      }
    };

    sandbox = {
      window,
      document,
      state,
      console,
      fetch: jest.fn()
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);

    for (const file of ['end-reading-list.js', 'end-navigation.js']) {
      const fullPath = path.resolve(__dirname, '../public/js/viewer', file);
      const content = fs.readFileSync(fullPath, 'utf8');
      const cleanContent = content
        .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
        .replace(/export\s+const\s+/g, 'const ')
        .replace(/export\s+let\s+/g, 'let ')
        .replace(/export\s+function\s+/g, 'function ')
        .replace(/export\s+async\s+function\s+/g, 'async function ')
        .replace(/export\s+\{[\s\S]*?\};?/g, '')
        .replace(/export\s+default\s+[\s\S]*?;?/g, '');

      vm.runInContext(cleanContent, sandbox);
    }
  });

  it('renders both Next in Series and Next in Reading List side-by-side when both exist', async () => {
    sandbox.state.viewerReturnContext = {
      readingListId: 'list-1',
      readingListName: 'My Reading List'
    };

    sandbox.state.ReadingLists.getReadingListDetails.mockResolvedValue({
      ok: true,
      items: [
        { comicId: 'c1', sortOrder: 0 },
        { comicId: 'rl-c2', sortOrder: 1 }
      ]
    });

    await sandbox.state.updateEndOfComicNavigation();

    const nav = document.getElementById('end-of-comic-navigation');
    const seriesBtn = document.getElementById('next-in-series-btn');
    const readingListBtn = document.getElementById('next-in-reading-list-btn');

    expect(nav.classList.contains('hidden')).toBe(false);
    expect(seriesBtn.classList.contains('hidden')).toBe(false);
    expect(readingListBtn.classList.contains('hidden')).toBe(false);

    // Verify click handlers
    seriesBtn.click();
    expect(sandbox.state.openComicViewer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'c2' }),
      {}
    );

    readingListBtn.click();
    expect(sandbox.state.openComicViewer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'rl-c2' }),
      expect.objectContaining({ readingListId: 'list-1' })
    );
  });

  it('dynamically follows reading list order when sortOrder changes', async () => {
    sandbox.state.viewerReturnContext = {
      readingListId: 'list-1',
      readingListName: 'My Reading List'
    };

    // First order: c1 -> rl-c2 -> rl-c3
    sandbox.state.ReadingLists.getReadingListDetails.mockResolvedValueOnce({
      ok: true,
      items: [
        { comicId: 'c1', sortOrder: 0 },
        { comicId: 'rl-c2', sortOrder: 1 },
        { comicId: 'rl-c3', sortOrder: 2 }
      ]
    });

    let nextComic = await sandbox.state.getNextComicInReadingList();
    expect(nextComic.id).toBe('rl-c2');

    // Reordered order: c1 -> rl-c3 -> rl-c2
    sandbox.state.ReadingLists.getReadingListDetails.mockResolvedValueOnce({
      ok: true,
      items: [
        { comicId: 'c1', sortOrder: 0 },
        { comicId: 'rl-c3', sortOrder: 1 },
        { comicId: 'rl-c2', sortOrder: 2 }
      ]
    });

    nextComic = await sandbox.state.getNextComicInReadingList();
    expect(nextComic.id).toBe('rl-c3');
  });

  it('does NOT suppress Next in Series when in a reading list', async () => {
    sandbox.state.viewerReturnContext = {
      readingListId: 'list-1'
    };

    const nextInSeries = await sandbox.state.getNextComicInSeries();
    expect(nextInSeries).not.toBeNull();
    expect(nextInSeries.id).toBe('c2');
  });

  describe('when the comic is in several reading lists', () => {
    const choice = (listId, nextId) => ({
      listId, listName: `List ${listId}`, position: 3, total: 17, next: { id: nextId, name: `${nextId}.cbz` }
    });
    const serverReturns = (...choices) => {
      sandbox.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, choices }) });
    };
    const button = () => document.getElementById('next-in-reading-list-btn');
    const options = () => [...document.querySelectorAll('#end-of-comic-navigation [data-list-id]')];
    const changeLink = () => document.querySelector('#end-of-comic-navigation [data-role="change-list"]');
    const chooserHidden = () => document.querySelector('#end-of-comic-navigation [data-role="list-chooser"]').classList.contains('hidden');

    it('asks which list to follow, then keeps that list', async () => {
      serverReturns(choice('a', 'n1'), choice('b', 'n2'));
      await sandbox.state.updateEndOfComicNavigation();

      expect(button().classList.contains('hidden')).toBe(false);
      expect(chooserHidden()).toBe(true);
      button().click();
      expect(chooserHidden()).toBe(false);
      expect(sandbox.state.openComicViewer).not.toHaveBeenCalled();
      expect(options().map((o) => o.dataset.listId)).toEqual(['a', 'b']);
      expect(options()[1].textContent).toContain('List b');
      expect(options()[1].textContent).toContain('3 of 17');
      expect(options()[1].textContent).toContain('Comic n2');

      options()[1].click();
      expect(sandbox.state.openComicViewer).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'n2' }),
        { readingListId: 'b', readingListName: 'List b' }
      );
      expect(sandbox.fetch).toHaveBeenCalledTimes(1);
      expect(sandbox.state.ReadingLists.getReadingLists).not.toHaveBeenCalled();
    });

    it('offers the same choice in fullscreen', async () => {
      serverReturns(choice('a', 'n1'), choice('b', 'n2'));
      await sandbox.state.updateEndOfComicNavigation();
      document.getElementById('fullscreen-next-in-reading-list-btn').click();
      document.querySelector('#fullscreen-end-of-comic-navigation [data-list-id="a"]').click();
      expect(sandbox.state.openComicViewer).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'n1' }), expect.objectContaining({ readingListId: 'a' })
      );
    });

    it('does not ask when every list leads to the same comic, nor commit to one of them', async () => {
      serverReturns(choice('a', 'n1'), choice('b', 'n1'));
      await sandbox.state.updateEndOfComicNavigation();
      button().click();
      expect(sandbox.state.openComicViewer).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1' }), {});
    });

    it('goes straight on when only one list continues', async () => {
      serverReturns(choice('a', 'n1'));
      await sandbox.state.updateEndOfComicNavigation();
      button().click();
      expect(sandbox.state.openComicViewer).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'n1' }), { readingListId: 'a', readingListName: 'List a' }
      );
    });

    it('follows the list I came from and lets me change it', async () => {
      sandbox.state.viewerReturnContext = { readingListId: 'b' };
      serverReturns(choice('a', 'n1'), choice('b', 'n2'));
      await sandbox.state.updateEndOfComicNavigation();

      button().click();
      expect(sandbox.state.openComicViewer).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'n2' }), expect.objectContaining({ readingListId: 'b' })
      );
      changeLink().click();
      expect(options().map((o) => o.dataset.listId)).toEqual(['a']);
      options()[0].click();
      expect(sandbox.state.openComicViewer).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'n1' }), expect.objectContaining({ readingListId: 'a' })
      );
    });

    it('still offers other lists when the one I came from has ended', async () => {
      sandbox.state.viewerReturnContext = { readingListId: 'finished' };
      serverReturns(choice('a', 'n1'));
      await sandbox.state.updateEndOfComicNavigation();
      expect(button().classList.contains('hidden')).toBe(true);
      expect(changeLink().classList.contains('hidden')).toBe(false);
    });

    it('drops the previous chooser when the next comic has no lists', async () => {
      serverReturns(choice('a', 'n1'), choice('b', 'n2'));
      await sandbox.state.updateEndOfComicNavigation();
      button().click();
      serverReturns();
      await sandbox.state.updateEndOfComicNavigation();
      expect(options()).toEqual([]);
      expect(chooserHidden()).toBe(true);
      expect(button().classList.contains('hidden')).toBe(true);
    });

    it('ignores a slow answer for a comic that is no longer open', async () => {
      let answer;
      sandbox.fetch.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      const pending = sandbox.state.updateEndOfComicNavigation();
      sandbox.state.currentComic = { id: 'another' };
      answer({ ok: true, json: async () => ({ ok: true, choices: [choice('a', 'n1')] }) });
      await pending;
      expect(button().classList.contains('hidden')).toBe(true);
    });
  });
});
