(() => {
  'use strict';
  const STORAGE_KEY = 'igDmOpenerEnabled';
  const API_KEY_STORAGE = 'igDmGeminiApiKey';

  const toggle = document.getElementById('toggle-switch');
  const statusText = document.getElementById('status-text');
  const apiKeyInput = document.getElementById('api-key-input');
  const saveKeyBtn = document.getElementById('save-key-btn');
  const keyStatus = document.getElementById('key-status');

  function updateUI(enabled) {
    toggle.checked = enabled;
    statusText.textContent = enabled ? 'Active on Instagram' : 'Paused';
    statusText.classList.toggle('active', enabled);
  }

  chrome.storage.local.get({ [STORAGE_KEY]: true, [API_KEY_STORAGE]: '' }, (result) => {
    updateUI(Boolean(result[STORAGE_KEY]));
    if (result[API_KEY_STORAGE]) {
      apiKeyInput.value = result[API_KEY_STORAGE];
      keyStatus.textContent = '✅ Gemini API key saved locally. Smart context translation is ready.';
    }
  });

  toggle.addEventListener('change', () => {
    const enabled = toggle.checked;
    updateUI(enabled);
    chrome.storage.local.set({ [STORAGE_KEY]: enabled });
  });

  saveKeyBtn.addEventListener('click', () => {
    const val = apiKeyInput.value.trim();
    chrome.storage.local.set({ [API_KEY_STORAGE]: val }, () => {
      keyStatus.textContent = val
        ? '✅ Saved! Refresh Instagram to use Smart Context Translation.'
        : 'ℹ️ API key cleared.';
    });
  });
})();
