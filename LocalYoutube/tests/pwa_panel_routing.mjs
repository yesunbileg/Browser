import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../extension/panel-routing.js",import.meta.url),"utf8");
const routePanel=vm.runInNewContext(source+"\nroutePanel;");
for(const [surface,type,reject,expected] of [["pwa","normal",false,"popup"],["unknown","normal",false,"popup"],["browser","app",false,"popup"],["browser","popup",false,"popup"],["browser","normal",false,"native"],["browser","normal",true,"popup"],["browser",null,false,"popup"]]){
 let calls=[];
 const api={runtime:{getURL:p=>"chrome-extension://test/"+p},windows:{get:async()=>({type}),create:async o=>{calls.push("popup");assert.equal(o.url,"chrome-extension://test/manager.html?targetTab=7");}},sidePanel:{open:async()=>{calls.push("native");if(reject)throw Error("gesture");}}};
 const r=await routePanel(api,{id:7,windowId:3},surface,type);
 assert.equal(r.t,expected);
 if(surface!=="browser"||type!=="normal")assert.ok(!calls.includes("native"));
}
console.log("PASS: seven native/popup routing cases");
