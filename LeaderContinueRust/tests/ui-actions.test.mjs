import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const script=fs.readFileSync(new URL("../extension/content.js",import.meta.url),"utf8");
function element(){
 const attrs={};
 return {hidden:true,style:{},textContent:"",title:"",
  setAttribute(k,v){attrs[k]=String(v)},getAttribute(k){return attrs[k]??null},
  toggleAttribute(){},getBoundingClientRect(){return {width:64,height:38,left:100,top:400,right:164,bottom:438}},
  setPointerCapture(){},addEventListener(){},append(){}};
}
test("review requires inspection confirmation and Stop before any fresh Start",async()=>{
 const dom=new Map();
 const root={innerHTML:"",getElementById(id){if(!dom.has(id))dom.set(id,element());return dom.get(id)},addEventListener(){}};
 const host=element();host.attachShadow=()=>root;
 const doc={querySelectorAll(){return []},getElementById(){return null},createElement(){return host},
  body:{append(){}},documentElement:{classList:{contains(){return false}},getAttribute(){return null}},
  addEventListener(){}};
 const window={addEventListener(){}};window.top=window;window.self=window;
 let phase="review",approved=0;
 const sent=[];
 const chrome={runtime:{
  onMessage:{addListener(){}},
  sendMessage(m,cb){
   sent.push(m.op);
   if(m.op==="stop"){phase="stopped";cb({ok:true,phase,reason:"Manual reset after review",nextAt:0});return;}
   cb({ok:true,phase,reason:"Unverified send; check previous chat",nextAt:0});
  }
 }};
 vm.runInNewContext(script,{window,document:doc,chrome,location:{href:"https://chatgpt.com/c/uuid"},
   performance:{now:()=>0},Date,matchMedia:()=>({matches:false}),
   setInterval:()=>1,console,innerWidth:1280,innerHeight:800,confirm:()=>{approved++;return true}},
   {timeout:3000});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(dom.get("toggle").textContent,"CHECK");
 await dom.get("toggle").onclick();
 assert.equal(approved,1);
 assert.equal(sent.filter(s=>s==="start").length,0);
 assert.equal(sent.filter(s=>s==="stop").length,1);
 assert.equal(dom.get("toggle").textContent,"OFF");
});
