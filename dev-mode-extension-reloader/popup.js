const listEl = document.getElementById('ext-list');
const countLabel = document.getElementById('count-label');
const statusBanner = document.getElementById('status-banner');
const reloadAllBtn = document.getElementById('reload-all-btn');
const refreshListBtn = document.getElementById('refresh-list-btn');
const reloadTabCheckbox = document.getElementById('reload-tab-checkbox');

function setStatus(message, isError = false) {
  statusBanner.textContent = message;
  statusBanner.classList.toggle('error', isError);
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(['reloadActiveTab']);
  reloadTabCheckbox.checked = Boolean(stored.reloadActiveTab);
}

async function renderDevExtensions() {
  const all = await chrome.management.getAll();
  const selfId = chrome.runtime.id;
  const devOnly = all.filter(
    (ext) =>
      ext.type === 'extension' &&
      ext.installType === 'development' &&
      ext.id !== selfId
  );

  countLabel.textContent = devOnly.length + ' dev';
  listEl.innerHTML = '';

  if (devOnly.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-msg';
    empty.textContent = 'No other unpacked Developer Mode extensions detected.';
    listEl.appendChild(empty);
    return;
  }

  for (const ext of devOnly) {
    const li = document.createElement('li');
    li.className = 'ext-item';

    const info = document.createElement('div');
    info.className = 'ext-info';

    const name = document.createElement('div');
    name.className = 'ext-name';
    name.textContent = ext.name;

    const meta = document.createElement('div');
    meta.className = 'ext-meta';
    meta.textContent =
      'v' + ext.version + ' · ' + (ext.enabled ? 'Enabled' : 'Disabled');

    info.appendChild(name);
    info.appendChild(meta);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini-btn';
    btn.textContent = 'Reload';
    btn.disabled = !ext.enabled || !ext.mayDisable;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = '...';
      const resp = await chrome.runtime.sendMessage({
        type: 'RELOAD_ONE_DEV',
        id: ext.id,
      });
      if (resp?.ok) {
        setStatus('Reloaded "' + ext.name + '"');
      } else {
        setStatus(resp?.error || 'Reload failed', true);
      }
      await renderDevExtensions();
    });

    li.appendChild(info);
    li.appendChild(btn);
    listEl.appendChild(li);
  }
}

reloadTabCheckbox.addEventListener('change', async () => {
  await chrome.storage.local.set({ reloadActiveTab: reloadTabCheckbox.checked });
});

reloadAllBtn.addEventListener('click', async () => {
  reloadAllBtn.disabled = true;
  setStatus('Reloading local Developer Mode extensions...');
  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'RELOAD_ALL_DEV',
      options: { reloadActiveTab: reloadTabCheckbox.checked },
    });
    if (resp?.ok) {
      const count = resp.result.reloaded.length;
      const tabNote = resp.result.tabReloaded ? ' + active tab' : '';
      setStatus('Reloaded ' + count + ' local dev extension(s)' + tabNote + '.');
    } else {
      setStatus(resp?.error || 'Failed to reload extensions.', true);
    }
  } catch (err) {
    setStatus(String(err), true);
  } finally {
    reloadAllBtn.disabled = false;
    await renderDevExtensions();
  }
});

refreshListBtn.addEventListener('click', () => {
  renderDevExtensions().catch((err) => setStatus(String(err), true));
});

loadSettings().then(renderDevExtensions).catch((err) => setStatus(String(err), true));
