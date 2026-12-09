import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../extension/options.js', import.meta.url), 'utf8');
async function execute(search) {
  let reloads = 0, writes = 0;
  const label = {textContent: ''};
  const button = {addEventListener() {}};
  const document = {
    addEventListener() {},
    getElementById(id) {return id === 'status' ? label : button;}
  };
  const context = vm.createContext({
    document,
    chrome: {
      runtime: {reload() {reloads++;}},
      storage: {
        sync: {get(_x, callback) {callback({reloadPage: false});}},
        local: {async set(data) {
          assert.equal(typeof data.extensionsReloaderSelfReloadAt, 'number');
          writes++;
        }}
      }
    },
    window: {location: {}},
    location: {protocol: 'chrome-extension:', pathname: '/options.html', search},
    Date, setTimeout() {}, console: {log() {}}
  });
  vm.runInContext(SOURCE, context);
  await new Promise(r => setTimeout(r, 10));
  return {reloads, writes, label: label.textContent};
}
test('normal options page never reloads the extension', async () => {
  const result = await execute('');
  assert.equal(result.reloads, 0);
  assert.equal(result.writes, 0);
});
test('exact selfreload command reloads only the current extension once', async () => {
  const result = await execute('?selfreload=1');
  assert.equal(result.reloads, 1);
  assert.equal(result.writes, 1);
});
test('arbitrary query string cannot trigger self-reload', async () => {
  const result = await execute('?selfreload=1&x=2');
  assert.equal(result.reloads, 0);
});
