from pathlib import Path
import json
root=Path('/mnt/work/PROJECTS/Browser.JS/ExtensionsReloader/extension')
p=root/'background.js'
s=p.read_text()
start=s.index('function reloadExtensions() {')
end=s.index('chrome.windows.onFocusChanged.addListener',start)
s=s[:start]+'''// URL reload requests are handled by the MV3 webNavigation observer below.
// The original store copy is saved unchanged in ../source-2.0.
let lastNavigationReload = {url: "", at: 0};
async function reloadExtensions(onlyExtensionId = null) {
  const extensions = await chrome.management.getAll();
  const eligible = extensions.filter(ext =>
    ext.installType === 'development' && ext.enabled === true &&
    ext.id !== chrome.runtime.id &&
    (!onlyExtensionId || ext.id === onlyExtensionId)
  );
  if (onlyExtensionId && eligible.length !== 1) {
    console.warn('Requested unpacked extension not found or disabled');
    chrome.action.setBadgeText({text: '!'});
    return false;
  }
  let ok = true;
  for (const ext of eligible) {
    try {
      await chrome.management.setEnabled(ext.id, false);
      await chrome.management.setEnabled(ext.id, true);
      if (ext.type === 'packaged_app') await chrome.management.launchApp(ext.id);
      console.log(ext.name + ' reloaded');
    } catch (error) {
      ok = false;
      console.error('Reload failed for ' + ext.name, error);
      // Do not claim success or implicitly retry an uncertain toggle.
      break;
    }
  }
  if (eligible.length) {
    chrome.action.setBadgeText({text: ok ? 'OK' : '!'});
    chrome.action.setBadgeBackgroundColor({color: ok ? '#4cb749' : '#cc3333'});
    if (ok) setTimeout(() => chrome.action.setBadgeText({text: ''}), 1000);
  }
  if (ok) {
    const item = await chrome.storage.sync.get('reloadPage');
    if (item?.reloadPage) {
      const tab = await getCurrentTab();
      if (tab && !isTriggerUrl(tab.url)) await chrome.tabs.reload(tab.id);
    }
  }
  return ok && eligible.length > 0;
}

function isTriggerUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && url.hostname === RELOAD_TRIGGER_HOSTNAME &&
      !url.port && url.pathname === '/';
  } catch { return false; }
}
function targetForUrl(value) {
  if (!isTriggerUrl(value)) return undefined;
  const url = new URL(value);
  if ([...url.searchParams.keys()].some(k => k !== 'id')) return undefined;
  const ids = url.searchParams.getAll('id');
  if (ids.length > 1) return undefined;
  const id = ids.length === 1 ? ids[0] : null;
  if (id !== null && !/^[a-p]{32}$/.test(id)) return undefined;
  return {id};
}
function triggerFromNavigation(details) {
  if (details?.frameId !== 0 || !Number.isInteger(details.tabId) || details.tabId < 0) return;
  const target = targetForUrl(details.url);
  if (!target) return;
  const now = Date.now();
  if (lastNavigationReload.url === details.url && now - lastNavigationReload.at < 2500) return;
  lastNavigationReload = {url: details.url, at: now};
  // This entrypoint intentionally reloads only development extensions. Passing
  // ?id=<extension_id> targets one unpacked extension without touching others.
  void reloadExtensions(target.id);
  // Close only a genuinely fresh blank tab; do not close an existing user tab.
  void chrome.tabs.get(details.tabId).then(tab => {
    if (tab && (tab.url === 'about:blank' || !tab.url) &&
        isTriggerUrl(tab.pendingUrl || details.url))
      return chrome.tabs.remove(details.tabId);
  }).catch(() => {});
}

'''+s[end:]
start=s.index('// intercept url')
end=s.index('chrome.action.onClicked.addListener',start)
s=s[:start]+'''// MV3: non-blocking webRequest can observe navigation but cannot cancel it.
// webNavigation is a second event source, including failed DNS navigations.
// Deduplicate both observations so one URL request reloads only once.
chrome.webNavigation.onBeforeNavigate.addListener(triggerFromNavigation,
  {url: [{hostEquals: RELOAD_TRIGGER_HOSTNAME, schemes: ['http']}]});
chrome.webRequest.onBeforeRequest.addListener(triggerFromNavigation,
  {urls: ['http://reload.extensions/*'], types: ['main_frame']});

'''+s[end:]
p.write_text(s)
m=root/'manifest.json'
data=json.loads(m.read_text())
data.pop('key',None)
data.pop('update_url',None)
data['name']='Extensions Reloader (Fixed)'
data['version']='2.0.1'
data['description']='Reload unpacked extensions by visiting http://reload.extensions/ (or ?id=EXTENSION_ID for one).'
data['host_permissions']=['http://reload.extensions/*']
data['permissions']=list(dict.fromkeys(data['permissions']+['webNavigation']))
m.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
print('Modified',len(s),'bytes and manifest',data['version'])
