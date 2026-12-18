/**
 * @jest-environment jsdom
 *
 * While the app initializes, the placeholder cards stay up until the router
 * opens the real first screen. Rendering the root view before that flashed the
 * Libraries screen just before jumping to the In Progress publishers.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function setup(appState) {
  const state = {
    currentView: 'root',
    showRootFolderList: jest.fn(),
    showPublisherList: jest.fn(),
    updateFilterButtonCounts: jest.fn(),
    ...appState
  };
  const sandbox = { window: {}, document, console, state };
  vm.createContext(sandbox);
  const source = fs.readFileSync(path.join(__dirname, '../public/js/library/alpha-list.js'), 'utf8')
    .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '');
  const body = source.slice(source.indexOf('export function applyFilterAndRender')).replace('export ', '');
  vm.runInContext(body.slice(0, body.indexOf('\n}\n') + 3), sandbox);
  return { state, render: sandbox.applyFilterAndRender };
}

describe('first screen during startup', () => {
  test('does not render the Libraries screen before the router picks the first screen', () => {
    const { state, render } = setup({ _isAppInitializing: true, router: {} });
    render();
    expect(state.showRootFolderList).not.toHaveBeenCalled();
    expect(state.updateFilterButtonCounts).toHaveBeenCalledTimes(1);
  });

  test('renders the Libraries screen normally after startup', () => {
    const { state, render } = setup({ _isAppInitializing: false, router: {} });
    render();
    expect(state.showRootFolderList).toHaveBeenCalledTimes(1);
  });

  test('still renders during startup when there is no router to do it', () => {
    const { state, render } = setup({ _isAppInitializing: true, router: null });
    render();
    expect(state.showRootFolderList).toHaveBeenCalledTimes(1);
  });

  test('still renders other views during startup', () => {
    const { state, render } = setup({ _isAppInitializing: true, router: {}, currentView: 'publishers' });
    render();
    expect(state.showPublisherList).toHaveBeenCalledTimes(1);
  });
});
