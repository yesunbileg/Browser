const DEFAULT_SETTINGS = {
  reloadActiveTab: false,
  delayMs: 120,
};

async function getSettings() {
  try {
    const stored = await chrome.storage.local.get(['reloadActiveTab', 'delayMs']);
    return {
      reloadActiveTab:
        typeof stored.reloadActiveTab === 'boolean'
          ? stored.reloadActiveTab
          : DEFAULT_SETTINGS.reloadActiveTab,
      delayMs:
        typeof stored.delayMs === 'number'
          ? stored.delayMs
          : DEFAULT_SETTINGS.delayMs,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reloads a single local Developer Mode extension by disabling and re-enabling it.
 * Chrome re-reads manifest.json and restarts the extension's service worker.
 */
async function reloadSingleExtension(extId, delayMs = 120) {
  await chrome.management.setEnabled(extId, false);
  await sleep(delayMs);
  await chrome.management.setEnabled(extId, true);
}

/**
 * Finds all unpacked extensions loaded via chrome://extensions Developer Mode
 * (installType === 'development') and reloads every enabled one safely, skipping self.
 */
async function reloadAllDevExtensions(options = {}) {
  const settings = await getSettings();
  const delayMs = typeof options.delayMs === 'number' ? options.delayMs : settings.delayMs;
  const shouldReloadTab =
    typeof options.reloadActiveTab === 'boolean'
      ? options.reloadActiveTab
      : settings.reloadActiveTab;

  const allItems = await chrome.management.getAll();
  const selfId = chrome.runtime.id;

  const devExtensions = allItems.filter(
    (item) =>
      item.type === 'extension' &&
      item.installType === 'development' &&
      item.id !== selfId &&
      item.enabled &&
      item.mayDisable
  );

  const reloaded = [];
  const failed = [];

  for (const ext of devExtensions) {
    try {
      await reloadSingleExtension(ext.id, delayMs);
      reloaded.push({ id: ext.id, name: ext.name, version: ext.version });
    } catch (err) {
      failed.push({ id: ext.id, name: ext.name, error: String(err) });
    }
  }

  let tabReloaded = false;
  if (shouldReloadTab && chrome.tabs) {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab && typeof activeTab.id === 'number') {
      await chrome.tabs.reload(activeTab.id);
      tabReloaded = true;
    }
  }

  const prev = await chrome.storage.local.get(['totalReloads']);
  const totalReloads = (prev.totalReloads || 0) + reloaded.length;
  await chrome.storage.local.set({
    totalReloads,
    lastReloadedAt: new Date().toISOString(),
    lastReloadCount: reloaded.length,
  });

  // Flash badge count briefly
  if (chrome.action) {
    await chrome.action.setBadgeText({ text: String(reloaded.length) });
    await chrome.action.setBadgeBackgroundColor({ color: '#2563EB' });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: '' }).catch(() => {});
    }, 2500);
  }

  return { reloaded, failed, tabReloaded, totalReloads };
}

chrome.commands.onCommand.addListener((command) => {
  if (command === 'reload-dev-extensions') {
    reloadAllDevExtensions().catch(console.error);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'RELOAD_ALL_DEV') {
    reloadAllDevExtensions(message.options || {})
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message?.type === 'RELOAD_ONE_DEV' && message.id) {
    getSettings()
      .then((s) => reloadSingleExtension(message.id, s.delayMs))
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  return false;
});
