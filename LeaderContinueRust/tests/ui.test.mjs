import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const src=file=>fs.readFileSync(new URL("../extension/"+file,import.meta.url),"utf8");

test("Brave MV3 extension has one global popup, no slider and native host",()=>{
 const m=JSON.parse(src("manifest.json"));
 assert.equal(m.manifest_version,3);
 assert.equal(m.action.default_popup,"popup.html");
 assert.deepEqual(m.content_scripts[0].matches,["https://chatgpt.com/*"]);
 assert.deepEqual(m.permissions.includes("offscreen"),true);
 assert.deepEqual(m.permissions.includes("nativeMessaging"),true);
 assert.equal(m.background.type,"module");
 assert.equal(m.background.service_worker,"background.mjs");
});
test("floating UserJS face keeps drag, clock, ON OFF; no slider; red capture state",()=>{
 const s=src("content.js");
 for(const fragment of ['id="trigger"','id="clock"','id="toggle"','id="menu"','onpointerdown','onpointermove','5s'])
   assert.ok(s.includes(fragment),fragment);
 assert.ok(s.includes(":host([capturing]) #clock"),"must display red timer during capture");
 assert.equal(s.includes('id="interval"'),false);
 assert.equal(s.includes('test-https'),false);
 assert.equal(s.includes("sendNativeMessage"),false);
});
test("dedicated Web Worker sends heartbeat, not DOM or native host",()=>{
 const doc=src("clock.html"),bridge=src("clock.js"),ticker=src("ticker.js");
 assert.ok(doc.includes('clock.js'));
 assert.ok(bridge.includes('new Worker'));
 assert.ok(bridge.includes('lc5s-heartbeat'));
 assert.ok(ticker.includes('setInterval'));
 assert.equal(ticker.includes('chrome.'),false);
});
