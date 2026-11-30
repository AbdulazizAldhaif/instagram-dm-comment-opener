(() => {
  'use strict';

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg && msg.type === 'UPDATE_BADGE' && sender.tab && sender.tab.id) {
      const count = Number(msg.count || 0);
      const text = msg.enabled ? (count > 0 ? String(count) : 'ON') : 'OFF';
      const color = msg.enabled ? (count > 0 ? '#0095f6' : '#00ba7c') : '#71717a';

      chrome.action.setBadgeText({ tabId: sender.tab.id, text });
      chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color });
    }
  });
})();
