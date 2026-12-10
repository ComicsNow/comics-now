/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('Settings Devices - Custom Device Rename UI', () => {
  let sandbox;

  function loadModule(relPath) {
    const fullPath = path.resolve(__dirname, '../../..', relPath);
    const content = fs.readFileSync(fullPath, 'utf8');
    const cleanContent = content
      .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];?/g, '')
      .replace(/export\s+function\s+/g, 'function ')
      .replace(/export\s+async\s+function\s+/g, 'async function ');
    vm.runInContext(cleanContent, sandbox);
  }

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = `
      <div id="devices-list">
        <div class="device-card" data-card-device-id="dev-1">
          <span class="device-name-label">Old Device</span>
          <button type="button" class="device-rename-btn" data-rename-device-id="dev-1" data-device-name="Old Device">Rename</button>
          <button type="button" class="device-remove-btn" data-device-id="dev-1" data-device-name="Old Device">Remove</button>
        </div>
      </div>
    `;
    sandbox = {
      window,
      document,
      localStorage,
      state: { API_BASE_URL: 'http://localhost:3000' },
      fetch: jest.fn()
    };
    window.syncManager = {
      deviceId: 'dev-1',
      deviceName: 'Old Device',
      renameDevice: jest.fn(async (name) => ({ ok: true, deviceId: 'dev-1', deviceName: name.trim() }))
    };
    vm.createContext(sandbox);
    loadModule('public/js/settings/device-rename.js');
  });

  afterEach(() => {
    delete window.syncManager;
  });

  test('clicking Rename opens inline form and Save invokes syncManager.renameDevice', async () => {
    const container = document.getElementById('devices-list');
    const onRenamed = jest.fn(async () => {});
    const onStatus = jest.fn();

    sandbox.attachDeviceRenameHandlers(container, { onRenamed, onStatus });

    const renameBtn = container.querySelector('.device-rename-btn');
    renameBtn.click();

    const input = container.querySelector('.device-rename-input');
    const saveBtn = container.querySelector('.device-rename-save');
    expect(input).not.toBeNull();
    expect(input.value).toBe('Old Device');

    input.value = '  Living Room iPad  ';
    saveBtn.click();

    await new Promise(resolve => setTimeout(resolve, 0));

    expect(window.syncManager.renameDevice).toHaveBeenCalledWith('Living Room iPad');
    expect(onStatus).toHaveBeenCalledWith('Device renamed.', 'success', true);
    expect(onRenamed).toHaveBeenCalled();
  });

  test('rejects empty or >64 character names without calling renameDevice', async () => {
    const container = document.getElementById('devices-list');
    const onRenamed = jest.fn(async () => {});
    const onStatus = jest.fn();

    sandbox.attachDeviceRenameHandlers(container, { onRenamed, onStatus });
    container.querySelector('.device-rename-btn').click();

    const input = container.querySelector('.device-rename-input');
    const saveBtn = container.querySelector('.device-rename-save');

    input.value = '   ';
    saveBtn.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(window.syncManager.renameDevice).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledWith(expect.stringContaining('empty'), 'error', false);

    input.value = 'a'.repeat(65);
    saveBtn.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(window.syncManager.renameDevice).not.toHaveBeenCalled();
    expect(onStatus).toHaveBeenCalledWith(expect.stringContaining('64'), 'error', false);
  });

  test('Cancel closes inline rename form without saving', () => {
    const container = document.getElementById('devices-list');
    sandbox.attachDeviceRenameHandlers(container, { onRenamed: jest.fn(), onStatus: jest.fn() });

    container.querySelector('.device-rename-btn').click();
    expect(container.querySelector('.device-rename-form')).not.toBeNull();

    container.querySelector('.device-rename-cancel').click();
    expect(container.querySelector('.device-rename-form')).toBeNull();
  });
});
