import { state, smartListContainer, smartListView, smartListTitle, clearElement, render } from '../globals.js';
import { mountSortControlsInto } from './render/series-sort.js';

const clear = typeof clearElement === 'function' ? clearElement : (el) => { if (el) { if (typeof el.replaceChildren === 'function') el.replaceChildren(); else el.innerHTML = ''; } };
const renderContent = typeof render === 'function' ? render : (el, content) => {
  if (!el) return;
  if (content && typeof content === 'object' && typeof content.toHTML === 'function') {
    el.innerHTML = content.toHTML();
  } else if (content && typeof content === 'object' && content.__isRawHtml) {
    el.innerHTML = content.html;
  } else {
    el.innerHTML = String(content ?? '');
  }
};

export function renderAllComicsAsList() {
  const library = state.library || window.library;
  if (!library || !smartListContainer) return;
  
  const allComics = [];
  const currentRootFolder = state.currentRootFolder;
  const currentPublisher = state.currentPublisher;
  const currentSeries = state.currentSeries;

  const rootFolders = currentRootFolder ? [currentRootFolder] : Object.keys(library);
  
  rootFolders.forEach(rootPath => {
    const rootData = library[rootPath];
    if (!rootData || !rootData.publishers) return;
    
    const publishers = currentPublisher ? [currentPublisher] : Object.keys(rootData.publishers);
    publishers.forEach(pubName => {
      const pubData = rootData.publishers[pubName];
      if (!pubData || !pubData.series) return;
      
      const seriesNames = currentSeries ? [currentSeries] : Object.keys(pubData.series);
      seriesNames.forEach(seriesName => {
        const comics = pubData.series[seriesName];
        if (Array.isArray(comics)) {
          allComics.push(...comics);
        }
      });
    });
  });

  const showView = state.showView || window.showView;
  if (typeof showView === 'function') {
    showView(smartListView);
  }

  const mountSmartFilterHostInto = state.mountSmartFilterHostInto || window.mountSmartFilterHostInto;
  if (typeof mountSmartFilterHostInto === 'function') {
    mountSmartFilterHostInto(smartListView);
  }
  if (typeof mountSortControlsInto === 'function') {
    mountSortControlsInto(smartListView);
  }
  
  if (smartListTitle) {
    if (currentSeries) {
      smartListTitle.textContent = currentSeries;
    } else if (currentPublisher) {
      smartListTitle.textContent = currentPublisher;
    } else if (currentRootFolder) {
      const libraryNames = state.LIBRARY_NAMES || window.LIBRARY_NAMES || {};
      const label = libraryNames[currentRootFolder] || libraryNames[currentRootFolder.replace(/[\\\/]+$/, '')] || currentRootFolder.replace(/[\\\/]+$/, '').split(/[\\\/]/).pop() || currentRootFolder;
      smartListTitle.textContent = label;
    } else {
      smartListTitle.textContent = 'All Comics';
    }
  }

  const SmartLists = state.LibrarySmartLists || window.LibrarySmartLists || {};
  const scope = state.activeSmartFilter || null;
  const matchesScope = SmartLists.comicMatchesActiveSmartScope || (() => true);
  
  let comicsToRender = scope ? allComics.filter(matchesScope) : allComics;
  
  const getComicStatus = state.getComicStatus || window.getComicStatus;
  const activeFilter = state.activeFilter;

  if (activeFilter === 'in-progress') {
    comicsToRender = comicsToRender.filter(comic => typeof getComicStatus === 'function' ? getComicStatus(comic) === 'in-progress' : false);
  } else if (activeFilter === 'read') {
    comicsToRender = comicsToRender.filter(comic => typeof getComicStatus === 'function' ? getComicStatus(comic) === 'read' : false);
  } else if (activeFilter === 'unread') {
    comicsToRender = comicsToRender.filter(comic => typeof getComicStatus === 'function' ? getComicStatus(comic) === 'unread' : false);
  }

  const smartListAlphaFilter = typeof document !== 'undefined'
    ? document.getElementById('smart-list-alpha-filter')
    : null;

  if (comicsToRender.length === 0) {
    if (smartListAlphaFilter) clear(smartListAlphaFilter);
    const createEmptyMessage = state.createEmptyMessage || window.createEmptyMessage;
    renderContent(smartListContainer, typeof createEmptyMessage === 'function' 
      ? createEmptyMessage('No comics found matching your filters.') 
      : 'No comics found matching your filters.');
    return;
  }

  const renderComicCards = state.renderComicCards || window.renderComicCards;
  if (typeof renderComicCards === 'function') {
    if (smartListAlphaFilter) {
      renderAlphaFilter(
        smartListAlphaFilter,
        comicsToRender,
        (filtered) => renderComicCards(filtered, 'smart-list'),
        'comics'
      );
    }
    renderComicCards(comicsToRender, 'smart-list');
  }
}

export function applyFilterAndRender(options = {}) {
  const updateFilterButtonCounts = state.updateFilterButtonCounts || window.updateFilterButtonCounts;
  if (!options.skipCountUpdate && typeof updateFilterButtonCounts === 'function') {
    updateFilterButtonCounts();
  }

  const currentView = state.currentView;
  if (currentView === 'comic') {
    return;
  }

  // During startup the router opens the first screen right after the library
  // loads. Rendering the root view here would flash the Libraries screen first.
  if (currentView === 'root' && state._isAppInitializing && state.router) {
    return;
  }

  const mode = state.smartListViewMode || 'folders';
  const SMART_LIST_VIEWS = ['latest', 'downloaded', 'guided', 'manga', 'non-manga'];

  // If in list mode and not currently in a specific flat view or search,
  // render the current context as a flat list.
  if (mode === 'list' && !SMART_LIST_VIEWS.includes(currentView) && currentView !== 'search' && currentView !== 'folder') {
    return renderAllComicsAsList();
  }

  const showPublisherList = state.showPublisherList || window.showPublisherList;
  const showSeriesList = state.showSeriesList || window.showSeriesList;
  const showComicList = state.showComicList || window.showComicList;
  const showFolderView = state.showFolderView || window.showFolderView;
  const showRootFolderList = state.showRootFolderList || window.showRootFolderList;
  const renderLatestSmartList = state.renderLatestSmartList || window.renderLatestSmartList;
  const renderDownloadedSmartList = state.renderDownloadedSmartList || window.renderDownloadedSmartList;
  const renderGuidedSmartList = state.renderGuidedSmartList || window.renderGuidedSmartList;
  const renderMangaSmartList = state.renderMangaSmartList || window.renderMangaSmartList;
  const rerenderSearchResults = state.rerenderSearchResults || window.rerenderSearchResults;

  switch (currentView) {
    case 'publishers':
      if (typeof showPublisherList === 'function') {
        showPublisherList(state.currentRootFolder, { force: true });
      }
      break;
    case 'series':
      if (typeof showSeriesList === 'function') {
        showSeriesList(state.currentPublisher, { force: true });
      }
      break;
    case 'comics':
      if (typeof showComicList === 'function') {
        showComicList(state.currentSeries);
      }
      break;
    case 'folder':
      if (typeof showFolderView === 'function') {
        showFolderView(state.currentFolderPath, { force: true });
      } else if (typeof showRootFolderList === 'function') {
        showRootFolderList({ force: true, skipCountUpdate: true });
      }
      break;
    case 'latest':
      if (typeof renderLatestSmartList === 'function') {
        renderLatestSmartList();
      }
      break;
    case 'downloaded':
      if (typeof renderDownloadedSmartList === 'function') {
        renderDownloadedSmartList();
      }
      break;
    case 'guided':
      if (typeof renderGuidedSmartList === 'function') {
        renderGuidedSmartList();
      }
      break;
    case 'manga':
      if (typeof renderMangaSmartList === 'function') {
        renderMangaSmartList();
      }
      break;
    case 'search':
      if (typeof rerenderSearchResults === 'function') {
        rerenderSearchResults();
      }
      break;
    default:
      if (typeof showRootFolderList === 'function') {
        showRootFolderList({ force: true, preserveSmartFilter: true, skipCountUpdate: true });
      }
  }
}

export function renderAlphaFilter(targetDiv, data, renderFn, type) {
  clear(targetDiv);
  if (!targetDiv.classList.contains('edge-index')) {
    targetDiv.classList.add('edge-index');
  }
  const characters = ['All', '#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];
  characters.forEach(char => {
    const button = document.createElement('button');
    button.className = 'alpha-filter-btn edge-index-item';
    if (char === state.activeAlphaFilter) {
      button.classList.add('active');
    }
    button.textContent = char;
    button.setAttribute('data-char', char);
    button.setAttribute('aria-label', `Filter by ${char}`);
    button.addEventListener('click', (e) => {
      state.activeAlphaFilter = char;
      if (typeof window !== 'undefined') {
        window.activeAlphaFilter = char;
      }
      targetDiv.querySelectorAll('.alpha-filter-btn').forEach(btn => btn.classList.remove('active'));
      e.target.classList.add('active');

      if (char === 'All') {
        renderFn(data);
        return;
      }

      const applyDisplayInfoToComic = state.applyDisplayInfoToComic || window.applyDisplayInfoToComic;

      if (type === 'comics') {
        const filteredData = data.filter(item => {
          const info = typeof applyDisplayInfoToComic === 'function' ? applyDisplayInfoToComic(item) : item;
          const label = info.displayTitle || item.name || '';
          const firstChar = label.charAt(0).toUpperCase();
          return (char === '#' && !isNaN(parseInt(firstChar))) || (char === firstChar);
        });
        renderFn(filteredData);
      } else if (type === 'folder' || type === 'folders') {
        const filteredFolders = (data.folders || []).filter(item => {
          const label = item.name || '';
          const firstChar = label.charAt(0).toUpperCase();
          return (char === '#' && !isNaN(parseInt(firstChar))) || (char === firstChar);
        });
        const filteredComics = (data.comics || []).filter(item => {
          const info = typeof applyDisplayInfoToComic === 'function' ? applyDisplayInfoToComic(item) : item;
          const label = info.displayTitle || item.name || '';
          const firstChar = label.charAt(0).toUpperCase();
          return (char === '#' && !isNaN(parseInt(firstChar))) || (char === firstChar);
        });
        renderFn({ ...data, folders: filteredFolders, comics: filteredComics });
      } else { // publishers, series
        const filteredData = {};
        for (const key in data) {
          const firstChar = key.charAt(0).toUpperCase();
          if ((char === '#' && !isNaN(parseInt(firstChar))) || (char === firstChar)) {
            filteredData[key] = data[key];
          }
        }
        renderFn(filteredData);
      }
    });
    targetDiv.appendChild(button);
  });

  if (!targetDiv._hasEdgeScrubber && typeof window !== 'undefined' && typeof document !== 'undefined') {
    targetDiv._hasEdgeScrubber = true;
    let isTouching = false;
    targetDiv.addEventListener('touchstart', () => { isTouching = true; }, { passive: true });
    targetDiv.addEventListener('touchmove', (e) => {
      if (!isTouching || !e.touches || !e.touches[0]) return;
      const touch = e.touches[0];
      const el = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(touch.clientX, touch.clientY) : null;
      if (el && el.classList && el.classList.contains('alpha-filter-btn') && !el.classList.contains('active')) {
        el.click();
      }
    }, { passive: true });
    targetDiv.addEventListener('touchend', () => { isTouching = false; }, { passive: true });
    targetDiv.addEventListener('touchcancel', () => { isTouching = false; }, { passive: true });
  }

  const applyDisplayInfoToComic = state.applyDisplayInfoToComic || window.applyDisplayInfoToComic;

  // If a filter is already active (other than 'All'), apply it immediately
  if (state.activeAlphaFilter !== 'All') {
    if (type === 'comics') {
      const filteredData = data.filter(item => {
        const info = typeof applyDisplayInfoToComic === 'function' ? applyDisplayInfoToComic(item) : item;
        const label = info.displayTitle || item.name || '';
        const firstChar = label.charAt(0).toUpperCase();
        return (state.activeAlphaFilter === '#' && !isNaN(parseInt(firstChar))) || (state.activeAlphaFilter === firstChar);
      });
      renderFn(filteredData);
    } else if (type === 'folder' || type === 'folders') {
      const filteredFolders = (data.folders || []).filter(item => {
        const label = item.name || '';
        const firstChar = label.charAt(0).toUpperCase();
        return (state.activeAlphaFilter === '#' && !isNaN(parseInt(firstChar))) || (state.activeAlphaFilter === firstChar);
      });
      const filteredComics = (data.comics || []).filter(item => {
        const info = typeof applyDisplayInfoToComic === 'function' ? applyDisplayInfoToComic(item) : item;
        const label = info.displayTitle || item.name || '';
        const firstChar = label.charAt(0).toUpperCase();
        return (state.activeAlphaFilter === '#' && !isNaN(parseInt(firstChar))) || (state.activeAlphaFilter === firstChar);
      });
      renderFn({ ...data, folders: filteredFolders, comics: filteredComics });
    } else {
      const filteredData = {};
      for (const key in data) {
        const firstChar = key.charAt(0).toUpperCase();
        if ((state.activeAlphaFilter === '#' && !isNaN(parseInt(firstChar))) || (state.activeAlphaFilter === firstChar)) {
          filteredData[key] = data[key];
        }
      }
      renderFn(filteredData);
    }
  } else {
    renderFn(data);
  }
}

export const LibraryAlphaList = {
  renderAllComicsAsList,
  applyFilterAndRender,
  renderAlphaFilter
};

// Expose on state & window for transitional compatibility
state.LibraryAlphaList = LibraryAlphaList;
Object.assign(state, LibraryAlphaList);

if (typeof window !== 'undefined') {
  window.LibraryAlphaList = LibraryAlphaList;
  Object.assign(window, LibraryAlphaList);
}
