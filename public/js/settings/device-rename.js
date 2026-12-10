/**
 * Inline device rename UI helpers for Settings -> Registered Devices.
 */

import { state } from '../globals.js';

function createRenameForm(currentName, onSave, onCancel) {
  const form = document.createElement('div');
  form.className = 'device-rename-form flex flex-wrap items-center gap-2 mt-2';

  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 64;
  input.value = currentName || '';
  input.placeholder = 'Enter device name';
  input.className = 'device-rename-input bg-gray-900 text-white border border-gray-600 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-hidden';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.textContent = 'Save';
  saveBtn.className = 'device-rename-save bg-blue-600 hover:bg-blue-700 text-white font-semibold py-1.5 px-3 rounded-lg text-sm transition-colors';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.className = 'device-rename-cancel bg-gray-700 hover:bg-gray-600 text-gray-200 font-semibold py-1.5 px-3 rounded-lg text-sm transition-colors';

  saveBtn.addEventListener('click', () => onSave(input.value, saveBtn));
  cancelBtn.addEventListener('click', () => onCancel());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onSave(input.value, saveBtn);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  });

  form.appendChild(input);
  form.appendChild(saveBtn);
  form.appendChild(cancelBtn);
  return { form, input };
}

async function performRename(deviceId, trimmedName) {
  if (typeof window !== 'undefined' && window.syncManager && typeof window.syncManager.renameDevice === 'function') {
    return window.syncManager.renameDevice(trimmedName);
  }

  const apiBaseUrl = (typeof state !== 'undefined' && state.API_BASE_URL) || (typeof window !== 'undefined' && window.API_BASE_URL) || '';
  const res = await fetch(`${apiBaseUrl}/api/v1/device/${encodeURIComponent(deviceId)}/name`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceName: trimmedName })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: data.message || 'Failed to rename device' };
  }
  const updatedName = data.deviceName || trimmedName;
  try {
    localStorage.setItem('comicsNow_deviceName', updatedName);
  } catch (_) {}
  return { ok: true, deviceId, deviceName: updatedName };
}

export function attachDeviceRenameHandlers(container, { onRenamed, onStatus } = {}) {
  if (!container) return;

  container.querySelectorAll('.device-rename-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.device-card') || btn.parentElement?.parentElement;
      if (!card) return;

      const existing = card.querySelector('.device-rename-form');
      if (existing) {
        existing.remove();
        return;
      }

      const deviceId = btn.dataset.renameDeviceId;
      const currentName = btn.dataset.deviceName || '';

      const { form, input } = createRenameForm(
        currentName,
        async (rawValue, saveBtn) => {
          const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
          if (!trimmed) {
            if (typeof onStatus === 'function') onStatus('Device name cannot be empty', 'error', false);
            return;
          }
          if (trimmed.length > 64) {
            if (typeof onStatus === 'function') onStatus('Device name must be 64 characters or fewer', 'error', false);
            return;
          }

          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving...';
          try {
            const result = await performRename(deviceId, trimmed);
            if (!result.ok) {
              throw new Error(result.error || 'Failed to rename device');
            }
            form.remove();
            if (typeof onStatus === 'function') onStatus('Device renamed.', 'success', true);
            if (typeof onRenamed === 'function') await onRenamed();
          } catch (err) {
            if (typeof onStatus === 'function') onStatus(`Failed to rename device: ${err.message}`, 'error', false);
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save';
          }
        },
        () => form.remove()
      );

      card.appendChild(form);
      if (typeof input.focus === 'function') input.focus();
    });
  });
}
