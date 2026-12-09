import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const STORE = 'fimgfedafeadlieiabdeeaodndnlbhid';
const FIXED = 'hadeabikklmclilacgacokopdmbfdhbp';
const LEADER = 'nmbhcpfoallmhldgnleopoooolfdejhd';
const LOCAL = 'hobbnbffaceldfpanemlddgdcgclbced';
const MEMORY = 'kaealhmmhimgdagiilfdpgplhaefaaep';
const DEV_RELOADER = 'ooidekdbgelplfknaddjpppgopmnpcln';
const URL_ONE = 'http://reload.extensions/?id=' + LEADER;
const pause = n => new Promise(resolve => setTimeout(resolve, n));

async function setup(opts = {}) {
  const handlers = {}, writes = [], badge = [], reloaded = [], removed = [], launches = [], receipts = [], waits = [], opened = [];
  let instance = 'worker-a', currentVersion = '4.7.2';
  const other = [
    {id: STORE, name: 'Extensions Reloader', type: 'extension', enabled: opts.storeEnabled ?? true, installType: 'normal'},
    {id: FIXED, name: 'Extensions Reloader (Fixed)', type: 'extension', enabled: true, installType: 'development'},
    {id: LEADER, name: 'Leader Auto Continue', type: 'extension', enabled: true, installType: 'development'},
    {id: LOCAL, name: 'LocalYoutube', type: 'extension', enabled: true, installType: 'development'},
    {id: MEMORY, name: 'Memory', type: 'extension', enabled: true, installType: 'development'},
    {id: 'disabled_other', name: 'Other', type: 'extension', enabled: false, installType: 'development'}
  ];
  const tabs = new Map([
    [10, {id: 10, windowId: 5, url: 'https://chatgpt.com/c/a', active: false}],
    [11, {id: 11, windowId: 6, url: 'https://other.example/', active: true}],
    [20, {id: 20, windowId: 5, url: 'about:blank', pendingUrl: URL_ONE, active: true}]
  ]);
  const local = {};
  const management = {
    async getAll() {return other.map(x => ({...x}));},
    async get(id) {
      const item = other.find(x => x.id === id);
      if (!item) throw Error('Not installed');
      return {...item};
    },
    async setEnabled(id, enabled) {
      writes.push([id, enabled]);
      const item = other.find(x => x.id === id);
      if (!item) throw Error('Unknown extension');
      const fault = opts.fail?.(id, enabled, writes);
      if (fault === 'before') throw Error('Synthetic toggle error');
      item.enabled = enabled;
      if (fault === 'after') throw Error('Synthetic uncertain toggle error');
    },
    async launchApp(id) {launches.push(id);}
  };
  const register = key => ({addListener(fn) {handlers[key] = fn;}});
  const chrome = {
    runtime: {id: FIXED, onStartup: register('startup'), onInstalled: register('installed'),
      async sendMessage(id, msg) {
        if (id !== LEADER || !opts.fullAvailable) throw Error('Target full reload unsupported');
        if (msg.channel !== 'extensions-reloader-full-v1') throw Error('Bad channel');
        if (msg.action === 'probe')
          return {ok:true, instance, version:currentVersion};
        if (msg.action === 'reload') {
          const previous = instance;
          instance = 'worker-b';
          currentVersion = opts.newVersion || '4.7.3';
          return {ok:true, instance: previous};
        }
        throw Error('Bad action');
      }
    },
    management,
    tabs: {
      onCreated: register('created'), onUpdated: register('updated'), onRemoved: register('removed'), onActivated: register('activated'),
      async get(id) {const tab = tabs.get(id); if (!tab) throw Error('No tab'); return {...tab};},
      async remove(id) {removed.push(id); tabs.delete(id);},
      async create(args) {opened.push({...args}); return {id: 99, ...args};},
      async reload(id) {reloaded.push(id);},
      async query() {return [...tabs.values()].filter(x => x.active);}
    },
    webNavigation: {onBeforeNavigate: register('nav'), onErrorOccurred: register('error')},
    commands: {onCommand: register('command')},
    action: {
      onClicked: register('click'),
      async setBadgeText(x) {badge.push(['text', x.text]);},
      async setBadgeBackgroundColor(x) {badge.push(['color', x.color]);}
    },
    alarms: {onAlarm: register('alarm'), async create() {}},
    storage: {
      sync: {async get() {return {reloadPage: opts.reloadPage ?? false};}},
      local: {async set(value) {Object.assign(local, value); receipts.push(value);}, async get() {return {...local};}}
    }
  };
  const consoleMock = {log() {},warn() {},error() {}};
  const context = vm.createContext({chrome, URL, Date, console: consoleMock,
    setTimeout(fn, milliseconds) {waits.push(milliseconds);fn();return 1;}});
  vm.runInContext(SOURCE, context);
  await pause(10); // Allow auto collision mitigation to complete.
  return {handlers, writes, badge, reloaded, removed, launches, receipts, waits, opened, other, tabs, local, management};
}
function receipt(h) {return h.local.extensionsReloaderLastReceipt;}
async function fire(h, event, url = URL_ONE, tabId = 20) {
  await h.handlers[event]({url, frameId: 0, tabId});
  await pause(10);
}

test('startup disables only the exact store v2.0, preserving all other extensions', async () => {
  const h = await setup();
  assert.equal(h.other.find(x => x.id === STORE).enabled, false);
  assert.deepEqual(h.writes, [[STORE, false]]);
  assert.ok(h.other.filter(x => x.id !== STORE && x.id !== 'disabled_other').every(x => x.enabled));
});

test('targeted URL reloads only Leader, deduplicates before/error events', async () => {
  const h = await setup();
  await fire(h, 'nav');
  await fire(h, 'error');
  assert.deepEqual(h.writes, [[STORE, false], [LEADER, false], [LEADER, true]]);
  assert.equal(receipt(h).ok, true);
  assert.equal(receipt(h).attempted.length, 1);
});

test('plain URL reloads only ordinary enabled development extensions', async () => {
  const h = await setup();
  await fire(h, 'nav', 'http://reload.extensions/');
  assert.deepEqual(h.writes, [[STORE, false],
    [LEADER, false], [LEADER, true],
    [LOCAL, false], [LOCAL, true],
    [MEMORY, false], [MEMORY, true]]);
  assert.equal(receipt(h).ok, true);
});

test('mid-loop error repairs disabled extension and continues other extensions', async () => {
  let failedOnce = false;
  const h = await setup({fail(id, enabled) {
    if (id === LOCAL && enabled && !failedOnce) {failedOnce = true; return 'before';}
    return null;
  }});
  await fire(h, 'nav', 'http://reload.extensions/');
  assert.equal(receipt(h).ok, false, 'First enable error must be visible even if repaired');
  assert.equal(receipt(h).attempted.length, 3, 'Later extension must still be processed');
  assert.equal(receipt(h).attempted[1].restored, true);
  assert.ok(h.other.filter(x => x.installType === 'development').every(x => x.enabled || x.id === 'disabled_other'));
  assert.ok(h.writes.some(([id, enabled]) => id === MEMORY && enabled === true));
});

test('uncertain disable applied then rejected is repaired before moving on', async () => {
  let failedOnce = false;
  const h = await setup({fail(id, enabled) {
    if (id === LEADER && !enabled && !failedOnce) {failedOnce = true; return 'after';}
    return null;
  }});
  await fire(h, 'nav');
  assert.equal(receipt(h).ok, false);
  assert.equal(h.other.find(x => x.id === LEADER).enabled, true);
  assert.ok(h.writes.some(([id, enabled]) => id === LEADER && enabled === true));
});

test('disabled user extension remains disabled, not accidentally enabled', async () => {
  const h = await setup();
  await fire(h, 'nav', 'http://reload.extensions/');
  assert.equal(h.other.find(x => x.id === 'disabled_other').enabled, false);
  assert.equal(h.writes.some(([id]) => id === 'disabled_other'), false);
});

test('trigger on a new tab reloads captured previous tab and safely closes only new tab', async () => {
  const h = await setup({reloadPage: true});
  await h.handlers.activated({tabId: 10, windowId: 5});
  await h.handlers.created({id: 20, url: 'about:blank'});
  await h.handlers.activated({tabId: 20, windowId: 5});
  await fire(h, 'nav');
  assert.deepEqual(h.removed, [20]);
  assert.deepEqual(h.reloaded, [10]);
  assert.equal(receipt(h).tabReloaded, true);
});

test('stale prior tab or cross-window tab is never reloaded', async () => {
  const h = await setup({reloadPage: true});
  await h.handlers.activated({tabId: 11, windowId: 6});
  await fire(h, 'nav');
  assert.deepEqual(h.reloaded, []);
});

test('no reload after wrong route, frame, target or unknown parameter', async () => {
  const h = await setup();
  const original = h.writes.length;
  for (const url of ['http://evil.example/', 'https://reload.extensions/',
    'http://reload.extensions/bad', 'http://reload.extensions/?id=bad',
    'http://reload.extensions/?id=' + LEADER + '&id=' + LOCAL,
    'http://reload.extensions/?unused=1']) {
    await fire(h, 'nav', url);
  }
  await h.handlers.nav({url: URL_ONE, frameId: 1, tabId: 20});
  assert.equal(h.writes.length, original);
});

test('error-only DNS navigation reloads target, clears stale badge on alarm', async () => {
  const h = await setup();
  await fire(h, 'error');
  assert.deepEqual(h.writes.slice(-2), [[LEADER, false], [LEADER, true]]);
  await h.handlers.alarm({name: 'extensions-reloader-clear-status'});
  assert.deepEqual(h.badge.at(-1), ['text', '']);
});

test('missing requested target fails closed without writing other extensions', async () => {
  const h = await setup();
  const wanted = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  await fire(h, 'nav', 'http://reload.extensions/?id=' + wanted);
  assert.equal(receipt(h).ok, false);
  assert.equal(h.writes.length, 1);
});

test('store copy not controllable => refuses competing reload', async () => {
  const h = await setup({storeEnabled: false});
  h.other.find(x => x.id === STORE).enabled = true;
  h.management.setEnabled = async (id, enabled) => {
    if (id === STORE && enabled === false) throw Error('Denied');
    h.writes.push([id, enabled]);
  };
  await fire(h, 'nav');
  assert.equal(receipt(h).ok, false);
  assert.ok(h.writes.every(([id]) => id === STORE));
});


test('new chrome://newtab tab can be closed after a DNS error without touching previous page', async () => {
  const h = await setup({reloadPage: false});
  h.tabs.set(30, {id: 30, windowId: 5, url: 'chrome://newtab/', pendingUrl: URL_ONE});
  h.handlers.created({id: 30, url: 'chrome://newtab/'});
  await fire(h, 'nav', URL_ONE, 30);
  // During onBeforeNavigate the special URL may not have committed yet.
  h.tabs.set(30, {id: 30, windowId: 5, url: 'chrome-error://chromewebdata/', pendingUrl: URL_ONE});
  await h.handlers.updated(30, {status: 'complete'}, h.tabs.get(30));
  await pause(10);
  assert.deepEqual(h.removed, [30]);
});

test('existing user tab with a pending URL is not closed by error handling', async () => {
  const h = await setup();
  h.tabs.set(31, {id: 31, windowId: 5, url: 'https://example.org/', pendingUrl: URL_ONE});
  h.handlers.created({id: 31, url: 'https://example.org/'});
  await fire(h, 'nav', URL_ONE, 31);
  h.tabs.set(31, {id: 31, windowId: 5, url: 'chrome-error://chromewebdata/', pendingUrl: URL_ONE});
  await h.handlers.updated(31, {status: 'complete'}, h.tabs.get(31));
  await pause(10);
  assert.deepEqual(h.removed, []);
});

test('ported Dev Mode method waits 120ms between disable and enable', async () => {
  const h = await setup();
  await fire(h, 'nav');
  assert.deepEqual(h.waits, [120]);
  assert.deepEqual(h.writes.slice(-2), [[LEADER, false], [LEADER, true]]);
});

test('Reload All skips other reloaders and non-disableable extensions', async () => {
  const h = await setup();
  h.other.push({id: DEV_RELOADER, name: 'Dev Mode Extension Reloader', type: 'extension', enabled: true, installType: 'development', mayDisable: true});
  h.other.push({id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab', name: 'Policy-controlled', type: 'extension', enabled: true, installType: 'development', mayDisable: false});
  await fire(h, 'nav', 'http://reload.extensions/');
  assert.equal(receipt(h).ok, true);
  assert.deepEqual(Array.from(receipt(h).attempted, x => x.id), [LEADER, LOCAL, MEMORY]);
  assert.equal(h.writes.some(([id]) => id === DEV_RELOADER), false);
  assert.equal(h.writes.some(([id]) => id === 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab'), false);
  assert.deepEqual(h.waits, [120, 120, 120]);
});

test('full=1 uses cooperating runtime.reload, verifies new worker and manifest version', async () => {
  const h = await setup({fullAvailable:true, newVersion:'4.7.3'});
  await fire(h, 'nav', URL_ONE + '&full=1');
  const r = receipt(h);
  assert.equal(r.ok, true);
  assert.equal(r.method, 'full');
  assert.equal(r.attempted[0].method, 'full-runtime-reload');
  assert.equal(r.attempted[0].versionBefore, '4.7.2');
  assert.equal(r.attempted[0].versionAfter, '4.7.3');
  assert.deepEqual(h.writes, [[STORE, false]]);
  assert.deepEqual(h.opened, []);
});

test('uncooperative full reload does not silently disable/enable; opens official manager', async () => {
  const h = await setup();
  await fire(h, 'nav', URL_ONE + '&full=1');
  const r = receipt(h);
  assert.equal(r.ok, false);
  assert.equal(r.method, 'full');
  assert.equal(r.attempted[0].needsManual, true);
  assert.equal(r.manualPageOpened, true);
  assert.equal(h.opened[0].url, 'chrome://extensions/?id=' + LEADER);
  assert.deepEqual(h.writes, [[STORE, false]]);
});

test('unsafe or ambiguous full reload requests are rejected', async () => {
  const h = await setup({fullAvailable:true});
  for (const url of ['http://reload.extensions/?full=1',
    'http://reload.extensions/?full=0&id='+LEADER,
    URL_ONE+'&full=2',
    URL_ONE+'&full=1&full=1',
    URL_ONE+'&full=1&extra=1']) {
    await fire(h, 'nav', url);
  }
  assert.deepEqual(h.writes, [[STORE, false]]);
  assert.equal(receipt(h), undefined);
});
