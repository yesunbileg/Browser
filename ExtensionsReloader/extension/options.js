// Saves options to chrome.storage.sync.
function saveOptions() {
	console.log('in save options');

  const reloadPageVal = document.getElementById('reload_page_after_extension_reload').checked;
  chrome.storage.sync.set({
    'reloadPage': reloadPageVal
  }, function () {
    // Update status to let user know options were saved.
    const statusEl = document.getElementById('status');

    statusEl.textContent = 'Options saved.';
    setTimeout(function () {
      statusEl.textContent = '';
    }, 1000);
  });
}

// Restores select box and checkbox state using the preferences stored in chrome.storage.
function restoreOptions() {
  chrome.storage.sync.get({
    'reloadPage': false
  }, function (items) {
    document.getElementById('reload_page_after_extension_reload').checked = items.reloadPage;
  });
}

document.addEventListener('DOMContentLoaded', restoreOptions);
document.getElementById('save').addEventListener('click', saveOptions);

// Optional one-time terminal bootstrap for this *same* unpacked extension.
// Usage: brave 'chrome-extension://<this-extension-id>/options.html?selfreload=1'
// No extra native bridge, no request to reload other extensions.
if (location.protocol === 'chrome-extension:' &&
    location.pathname === '/options.html' && location.search === '?selfreload=1') {
  const label = document.getElementById('status');
  if (label) label.textContent = 'Reloading this extension only…';
  chrome.storage.local.set({extensionsReloaderSelfReloadAt: Date.now()})
    .then(() => chrome.runtime.reload())
    .catch(() => { if (label) label.textContent = 'Self-reload failed'; });
}
// Full Reload is available only for unpacked extensions that explicitly
// cooperate by calling chrome.runtime.reload() on themselves.
// Never silently substitute management.disable/enable for Full Reload.
const fullSelect = document.getElementById('full_reload_target');
const fullButton = document.getElementById('full_reload_button');
const fullStatus = document.getElementById('full_reload_status');

async function refreshFullReloadTargets() {
  if (!fullSelect || !fullButton) return;
  const all = await chrome.management.getAll();
  fullSelect.replaceChildren(new Option('Choose extension...', ''));
  for (const ext of all.filter(x => x.type === 'extension' &&
      x.installType === 'development' && x.enabled &&
      x.id !== chrome.runtime.id).sort((a, b) => a.name.localeCompare(b.name))) {
    fullSelect.add(new Option(ext.name + ' (v' + ext.version + ')', ext.id));
  }
  fullButton.disabled = !fullSelect.value;
}

function showFullReceipt(receipt) {
  if (!fullStatus || receipt?.method !== 'full') return;
  const item = receipt.attempted?.[0];
  if (receipt.ok && item?.method === 'full-runtime-reload') {
    fullStatus.textContent = 'Full Reload verified: ' + item.versionBefore +
      ' → ' + item.versionAfter + ' (new worker confirmed).';
  } else {
    fullStatus.textContent = 'Full Reload not verified. ' +
      (item?.error || receipt.error || 'Unknown error') +
      (receipt.manualPageOpened ? ' Use Reload in the opened extensions manager.' : '');
  }
}
if (fullSelect) {
  fullSelect.addEventListener('change', () => {
    fullButton.disabled = !/^[a-p]{32}$/.test(fullSelect.value);
  });
  fullButton.addEventListener('click', async () => {
    const id = fullSelect.value;
    if (!/^[a-p]{32}$/.test(id)) return;
    fullButton.disabled = true;
    fullStatus.textContent = 'Requesting verified Full Reload…';
    try {
      await chrome.tabs.create({url: 'http://reload.extensions/?id=' + id + '&full=1'});
    } catch (e) {
      fullStatus.textContent = 'Cannot start Full Reload: ' + String(e?.message || e);
    } finally {
      fullButton.disabled = false;
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    refreshFullReloadTargets().catch(e => {
      fullStatus.textContent = 'Cannot list extensions: ' + String(e?.message || e);
    });
    chrome.storage.local.get('extensionsReloaderLastReceipt')
      .then(x => showFullReceipt(x.extensionsReloaderLastReceipt)).catch(() => {});
  });
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes.extensionsReloaderLastReceipt)
      showFullReceipt(changes.extensionsReloaderLastReceipt.newValue);
  });
}
