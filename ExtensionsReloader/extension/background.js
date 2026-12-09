// Extensions Reloader (Fixed) v2.0.2
// Forked from the verbatim Brave store v2.0 at ../source-2.0.
// Only unpacked extensions are eligible. The store v2.0 handler is disabled,
// not removed, to prevent two independent reloaders racing one another.
'use strict';

const RELOAD_HOST = 'reload.extensions';
const STORE_RELOADER_ID = 'fimgfedafeadlieiabdeeaodndnlbhid';
const DEV_RELOADER_ID = 'ooidekdbgelplfknaddjpppgopmnpcln';
const FULL_CHANNEL = 'extensions-reloader-full-v1';
const RELOAD_DELAY_MS = 120;
const BADGE_CLEAR_ALARM = 'extensions-reloader-clear-status';
const RECEIPT_KEY = 'extensionsReloaderLastReceipt';
const RECENT_WINDOW_MS = 12_000;
const EMPTY_TAB_WINDOW_MS = 15_000;
const recentNavigations = new Map();
const newlyCreatedTabs = new Map();
const lastRealTabByWindow = new Map();
let running = false;

function isTriggerUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' && u.hostname === RELOAD_HOST &&
      !u.port && u.pathname === '/';
  } catch { return false; }
}

function parseTrigger(value) {
  if (!isTriggerUrl(value)) return null;
  const u = new URL(value);
  const keys = [...u.searchParams.keys()];
  if (keys.some(key => !['id', 'full'].includes(key)) ||
      u.searchParams.getAll('id').length > 1 ||
      u.searchParams.getAll('full').length > 1 ||
      u.username || u.password || u.hash) return null;
  const id = u.searchParams.get('id');
  const rawFull = u.searchParams.get('full');
  if (rawFull !== null && rawFull !== '1') return null;
  if (id !== null && !/^[a-p]{32}$/.test(id)) return null;
  if (rawFull === '1' && id === null) return null;
  return {id, full: rawFull === '1'};
}

function isRealPage(tab) {
  const url = tab?.url;
  return typeof url === 'string' && /^https?:\/\//.test(url) && !isTriggerUrl(url);
}

async function showBadge(ok, text = ok ? 'OK' : '!') {
  try {
    await chrome.action.setBadgeBackgroundColor({color: ok ? '#278a43' : '#c63838'});
    await chrome.action.setBadgeText({text});
    // Alarm is reliable even if the MV3 service worker suspends immediately.
    await chrome.alarms.create(BADGE_CLEAR_ALARM, {delayInMinutes: 0.5});
  } catch (e) {
    console.warn('Could not update reload badge', e);
  }
}

// Fail closed if the store handler is still enabled and cannot be disabled.
// Do not ever toggle any unrelated store extension.
async function ensureNoStoreCollision() {
  try {
    const store = await chrome.management.get(STORE_RELOADER_ID);
    if (!store) return true;
    if (store.enabled) {
      if (store.name !== 'Extensions Reloader' ||
          store.installType !== 'normal') return false;
      await chrome.management.setEnabled(STORE_RELOADER_ID, false);
    }
    const verified = await chrome.management.get(STORE_RELOADER_ID);
    return verified?.enabled === false;
  } catch (e) {
    // Chrome management.get rejects when the extension is not installed.
    // A new user profile may never have had the store copy.
    const all = await chrome.management.getAll().catch(() => null);
    if (!all) return false;
    const store = all.find(ext => ext.id === STORE_RELOADER_ID);
    return !store || store.enabled === false;
  }
}

async function reloadOne(ext) {
  let error = null;
  let restored = false;
  let disabledAttempted = false;
  try {
    disabledAttempted = true;
    await chrome.management.setEnabled(ext.id, false);
    await new Promise(resolve => setTimeout(resolve, RELOAD_DELAY_MS));
    await chrome.management.setEnabled(ext.id, true);
  } catch (e) {
    error = String(e?.message || e);
  } finally {
    // setEnabled(false) can take effect even when its promise rejects.
    // Check the actual state, and try to repair an uncertain partial toggle.
    if (disabledAttempted) {
      try {
        const current = await chrome.management.get(ext.id);
        if (!current?.enabled) await chrome.management.setEnabled(ext.id, true);
        const verified = await chrome.management.get(ext.id);
        restored = verified?.enabled === true;
      } catch (e) {
        try {
          await chrome.management.setEnabled(ext.id, true);
          restored = (await chrome.management.get(ext.id))?.enabled === true;
        } catch (repairError) {
          error ||= String(repairError?.message || repairError);
        }
      }
    }
  }
  if (!restored) error ||= 'Could not confirm that the extension was re-enabled';
  if (restored && !error && ext.type === 'packaged_app' &&
      typeof chrome.management.launchApp === 'function') {
    try { await chrome.management.launchApp(ext.id); }
    catch (e) { error = String(e?.message || e); }
  }
  return {id: ext.id, ok: !error && restored, restored, error};
}

// True full reload can only be initiated by a cooperating target calling
// chrome.runtime.reload() on itself. A third-party extension cannot invoke
// developerPrivate.reload() on another extension.
async function reloadOneFull(ext) {
  const message = action =>
    chrome.runtime.sendMessage(ext.id, {channel: FULL_CHANNEL, action});
  let before;
  try {
    before = await message('probe');
    if (!before?.ok || typeof before.instance !== 'string' ||
        typeof before.version !== 'string')
      throw new Error('Target has no verified full-reload handler');
  } catch (e) {
    return {id: ext.id, ok: false, restored: true, method: 'full',
      needsManual: true, error: 'Full reload requires target support: ' +
      String(e?.message || e)};
  }
  try {
    const accepted = await message('reload');
    if (!accepted?.ok || accepted.instance !== before.instance)
      throw new Error('Target did not acknowledge self-reload');
    for (let attempt = 0; attempt < 40; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      try {
        const current = await chrome.management.get(ext.id);
        if (!current?.enabled) continue;
        const after = await message('probe');
        if (after?.ok && after.instance !== before.instance &&
            typeof after.version === 'string')
          return {id: ext.id, ok: true, restored: true,
            method: 'full-runtime-reload', versionBefore: before.version,
            versionAfter: after.version};
      } catch { /* Extension is restarting: keep polling briefly. */ }
    }
    throw new Error('Full reload was requested but a new worker was not verified');
  } catch (e) {
    return {id: ext.id, ok: false, restored: false, method: 'full',
      needsManual: true, error: String(e?.message || e)};
  }
}

async function captureReloadTab(triggerTabId, triggerUrl) {
  if (!Number.isInteger(triggerTabId) || triggerTabId < 0) return null;
  let trigger = null;
  try { trigger = await chrome.tabs.get(triggerTabId); } catch { return null; }
  if (isRealPage(trigger)) return {id: trigger.id, windowId: trigger.windowId};
  if (!trigger || trigger.url !== 'about:blank' && trigger.url &&
      !isTriggerUrl(trigger.url) && !trigger.url.startsWith('chrome-error:')) return null;

  const prior = lastRealTabByWindow.get(trigger.windowId);
  if (prior != null && prior !== triggerTabId) {
    try {
      const tab = await chrome.tabs.get(prior);
      if (tab?.windowId === trigger.windowId && isRealPage(tab))
        return {id: prior, windowId: trigger.windowId};
    } catch {}
  }
  // Do not choose an arbitrary currently active tab in another window.
  return null;
}

async function reloadCapturedTab(candidate) {
  if (!candidate) return false;
  try {
    const latest = await chrome.tabs.get(candidate.id);
    if (!latest || latest.windowId !== candidate.windowId || !isRealPage(latest)) return false;
    await chrome.tabs.reload(candidate.id);
    return true;
  } catch { return false; }
}

async function closeOnlyFreshTrigger(tabId, triggerUrl) {
  const created = newlyCreatedTabs.get(tabId);
  if (!created || Date.now() - created.at > EMPTY_TAB_WINDOW_MS || created.closing) return false;
  // Never close a tab that was already a user page when first observed.
  if (created.initialUrl && !['about:blank', 'chrome://newtab/', 'chrome://new-tab-page/'].includes(created.initialUrl))
    return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || (tab.url !== 'about:blank' && tab.url !== '' &&
        tab.url !== triggerUrl && !tab.url?.startsWith('chrome-error:'))) return false;
    if (tab.pendingUrl && tab.pendingUrl !== triggerUrl) return false;
    created.closing = true;
    await chrome.tabs.remove(tabId);
    newlyCreatedTabs.delete(tabId);
    return true;
  } catch {
    created.closing = false;
    return false;
  }
}

async function reloadExtensions(targetId = null, context = null) {
  if (running) return {ok: false, error: 'Another reload is in progress'};
  running = true;
  const receipt = {at: Date.now(), targetId, method: context?.full ? 'full' : 'normal', attempted: [], ok: false, error: ''};
  try {
    if (!await ensureNoStoreCollision()) {
      receipt.error = 'Store Extensions Reloader is still enabled; no reload attempted';
      await showBadge(false);
      return receipt;
    }
    const list = await chrome.management.getAll();
    const eligible = list.filter(ext =>
      ext.enabled === true && ext.installType === 'development' &&
      ext.type === 'extension' && ext.mayDisable !== false &&
      ext.id !== chrome.runtime.id && ext.id !== STORE_RELOADER_ID &&
      ext.id !== DEV_RELOADER_ID &&
      !/^(?:Extensions Reloader(?: \(Fixed\))?|Dev Mode Extension Reloader)$/.test(ext.name) &&
      (targetId == null || ext.id === targetId)
    );
    if (!eligible.length) {
      receipt.error = 'No enabled unpacked extension matches the requested target';
      await showBadge(false);
      return receipt;
    }
    for (const ext of eligible) {
      const outcome = context?.full ? await reloadOneFull(ext) : await reloadOne(ext);
      receipt.attempted.push(outcome);
      if (!outcome.ok) console.error('Reload failed:', ext.id, outcome.error);
    }
    receipt.ok = receipt.attempted.every(entry => entry.ok);
    if (!receipt.ok) {
      receipt.error = 'One or more extensions failed to reload';
      if (context?.full && targetId && receipt.attempted.some(x => x.needsManual)) {
        // Do not claim a successful full reload or silently downgrade.
        // The browser's official extensions manager offers a real Reload button.
        try {
          await chrome.tabs.create({url: 'chrome://extensions/?id=' + targetId});
          receipt.manualPageOpened = true;
        } catch (e) {
          receipt.manualPageOpened = false;
          receipt.error += '; could not open extensions manager: ' + String(e);
        }
      }
    }
    await showBadge(receipt.ok);

    // Capture happened before closing the trigger tab. Reload only the exact
    // originally selected page, never whichever tab is active now.
    if (receipt.ok && context?.reloadPage && context?.reloadTab)
      receipt.tabReloaded = await reloadCapturedTab(context.reloadTab);
    return receipt;
  } catch (e) {
    receipt.error = String(e?.message || e);
    await showBadge(false);
    return receipt;
  } finally {
    try { await chrome.storage.local.set({[RECEIPT_KEY]: receipt}); } catch {}
    running = false;
  }
}

async function handleTrigger(details) {
  if (details?.frameId !== 0 || !Number.isInteger(details?.tabId) || details.tabId < 0) return;
  const target = parseTrigger(details.url);
  if (!target) return;
  const key = details.tabId + ':' + details.url;
  const now = Date.now();
  if ((recentNavigations.get(key) || 0) > now - RECENT_WINDOW_MS) return;
  recentNavigations.set(key, now);
  for (const [k, at] of recentNavigations)
    if (now - at > RECENT_WINDOW_MS) recentNavigations.delete(k);

  // Resolve the tab before we remove the specially-created trigger tab.
  const reloadTab = await captureReloadTab(details.tabId, details.url);
  const preference = await chrome.storage.sync.get({reloadPage: false}).catch(() => ({reloadPage: false}));
  const task = reloadExtensions(target.id, {reloadPage: preference.reloadPage === true, reloadTab, full: target.full});
  void closeOnlyFreshTrigger(details.tabId, details.url);
  await task;
}

// Web navigation fires even when the artificial reload.extensions name does not
// resolve. onErrorOccurred is a fallback; the per-tab key deduplicates both.
const urlFilter = {url: [{schemes: ['http'], hostEquals: RELOAD_HOST}]};
chrome.webNavigation.onBeforeNavigate.addListener(handleTrigger, urlFilter);
chrome.webNavigation.onErrorOccurred.addListener(handleTrigger, urlFilter);

chrome.tabs.onCreated.addListener(tab => {
  if (Number.isInteger(tab?.id))
    newlyCreatedTabs.set(tab.id, {at: Date.now(), initialUrl: tab.url || '', closing: false});
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const created = newlyCreatedTabs.get(tabId);
  if (!created) return;
  if (Date.now() - created.at > EMPTY_TAB_WINDOW_MS) {
    newlyCreatedTabs.delete(tabId);
    return;
  }
  // A real page already occupied this tab: it is no longer safe to auto-close.
  if (isRealPage(tab) && !tab.pendingUrl?.startsWith('http://reload.extensions/')) {
    newlyCreatedTabs.delete(tabId);
    return;
  }
  const trigger = tab.pendingUrl && parseTrigger(tab.pendingUrl);
  if (trigger && (tab.url?.startsWith('chrome-error:') || isTriggerUrl(tab.url) ||
      changeInfo.status === 'complete'))
    void closeOnlyFreshTrigger(tabId, tab.pendingUrl);
});
chrome.tabs.onRemoved.addListener(tabId => {newlyCreatedTabs.delete(tabId);});
chrome.tabs.onActivated.addListener(async ({tabId, windowId}) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (isRealPage(tab)) lastRealTabByWindow.set(windowId, tabId);
  } catch {}
});

chrome.commands.onCommand.addListener(command => {
  if (command === 'reload') void reloadExtensions();
});
chrome.action.onClicked.addListener(() => {void reloadExtensions();});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === BADGE_CLEAR_ALARM)
    void chrome.action.setBadgeText({text: ''});
});

// An extension update/startup clears stale error badges. Disable the old store
// copy immediately, before accepting reload URL events.
chrome.runtime.onStartup?.addListener(() => {void ensureNoStoreCollision();});
chrome.runtime.onInstalled?.addListener(() => {void ensureNoStoreCollision();});
void ensureNoStoreCollision();
