import test from "node:test";
import assert from "node:assert/strict";
import {REGISTRY,mergeRegistry,detach,cleanTitle,publicRows} from "../extension/registry.mjs";
const A="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",B="bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
const url=c=>"https://chatgpt.com/c/"+c;
const session=(chat,tabId,title,phase="capturing",updatedAt=1)=>({chat,tabId,title,url:url(chat),project:null,phase,runId:"run-"+tabId,updatedAt,startedAt:1,nextAt:5000,bearer:"SECRET"});
test("conversation identity survives identical titles and tab close",()=>{
  const a=session(A,11,"Same title"),b=session(B,12,"Same title");
  const rows=mergeRegistry({}, {11:a,12:b});
  assert.equal(Object.keys(rows).length,2);
  const paused=detach(a,2);
  const after=mergeRegistry(rows,{11:paused,12:b});
  assert.equal(after[A].phase,"paused");
  assert.equal(after[A].tabId,null);
  assert.equal(after[A].nextAt,0);
  assert.equal(after[B].phase,"capturing");
  assert.doesNotMatch(JSON.stringify(after),/SECRET/);
});
test("reattachment keeps chat title rather than making a duplicate row",()=>{
  const old=mergeRegistry({}, {11:detach(session(A,11,"My chat"),2)});
  const next=mergeRegistry(old,{99:session(A,99,"ChatGPT","capturing",3)});
  assert.equal(Object.keys(next).length,1);
  assert.equal(next[A].title,"My chat");assert.equal(next[A].tabId,99);
});
test("uncertain send remains CHECK, never automatically replayed",()=>{
  const a=detach(session(A,11,"Test","submitting"),2);
  assert.equal(a.phase,"review");
  assert.equal(a.captureReady,false);assert.equal(a.nextAt,null);
});
test("title cleanup and public view never disclose raw request fields",()=>{
  assert.equal(cleanTitle("ChatGPT - Continue chat review"),"Continue chat review");
  assert.equal(cleanTitle("ChatGPT"),"");
  const rows=publicRows(mergeRegistry({}, {11:session(A,11,"My chat")}));
  assert.equal(rows[0].title,"My chat");
  assert.deepEqual(Object.keys(rows[0]).sort(),["chat","title","phase","tabId","nextAt","reason","sent","runId"].sort());
});
