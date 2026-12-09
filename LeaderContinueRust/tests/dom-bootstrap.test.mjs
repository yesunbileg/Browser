import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const script=fs.readFileSync(new URL("../extension/content.js",import.meta.url),"utf8");
const CHAT="https://chatgpt.com/c/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
function element(){
  const attrs={};
  return {hidden:true,style:{},textContent:"",title:"",innerText:"",
    isConnected:true,disabled:false,childElementCount:1,
    getClientRects(){return [1]},
    getAttribute(k){return attrs[k]??null},
    setAttribute(k,v){attrs[k]=String(v)},
    toggleAttribute(k,on){if(on)attrs[k]="";else delete attrs[k]},
    getBoundingClientRect(){return {width:60,height:38,left:10,top:10,right:70,bottom:48}},
    addEventListener(){},setPointerCapture(){},focus(){},append(){},
    querySelector(){return null},querySelectorAll(){return []}};
}
function harness({draft="",sendEnabled=true,dropStop=false,full=false,quoted=false,holdIntent=false}={}){
  const route={href:CHAT,pathname:new URL(CHAT).pathname};
  let releaseIntent=null;
  const nodes=new Map();
  const root={innerHTML:"",getElementById(id){
    if(!nodes.has(id))nodes.set(id,element());
    return nodes.get(id);
  },addEventListener(){}};
  const host=element();host.attachShadow=()=>root;
  const editor=element();
  editor.innerText=draft;
  editor.querySelector=sel=>sel.includes("data-empty-paragraph") && !editor.innerText?element():null;
  editor.focus=()=>{};
  const btn=element();btn.disabled=!sendEnabled;
  let clicked=0,submitted="",failed=null,status="idle",runs=0,workerListener=null;
  const events=[];
  btn.click=()=>{events.push("dom-click");clicked++;submitted=editor.innerText;status="waiting-final"};
  const idle=element();
  const attachment=element();attachment.childElementCount=0;attachment.textContent="";
  const form=element();
  form.querySelectorAll=selector=>{
    if(selector.includes('aria-label="Ask ChatGPT"'))return [editor];
    if(selector.includes('aria-label="Send"'))return [btn];
    if(selector.includes('aria-label="Start Voice"'))return [idle];
    if(selector.includes('data-composer-attachments'))return [attachment];
    if(selector.includes('input[type="file"]'))return [];
    if(selector.includes('aria-label="Stop"'))return dropStop?[element()]:[];
    return [];
  };
  let limitVisible=full;
  const notice=element();
  notice.innerText="You've reached the maximum length for this conversation, but you can keep talking by starting a new chat.";
  notice.textContent=notice.innerText;
  notice.closest=()=>quoted?element():null;
  const doc={
    getElementById(){return null},
    querySelectorAll(selector){
      if(selector.includes("main div"))return limitVisible?[notice]:[];
      if(selector.includes("data-chatgpt-composer"))return [form];
      if(selector.includes("data-user-message-bubble"))return [];
      return [];
    },
    execCommand(action,_,value){
      if(action!=="insertText")return false;
      editor.innerText=value;return true;
    },
    createElement(){return host},
    body:{append(){}},
    documentElement:{classList:{contains(){return false}},getAttribute(){return null}},
    addEventListener(){}
  };
  const win={addEventListener(){}};win.self=win;win.top=win;
  const intervals=[];
  class Observer{observe(){}disconnect(){}}
  const chrome={runtime:{
    id:"lc5s-test",
    onMessage:{addListener(fn){workerListener=fn}},
    lastError:null,
    sendMessage(m,cb){
      if(m.op==="status")cb({ok:true,phase:status,reason:"",runId:"run1",nextAt:0});
      else if(m.op==="start"){runs++;status="capturing";cb({ok:true,phase:status,runId:"run1",reason:"Capturing"})}
      else if(m.op==="bootstrap_submit_intent"){events.push("intent");
        status="bootstrap-sending";
        if(holdIntent)releaseIntent=()=>cb({ok:true,phase:"bootstrap-sending",runId:"run1"});
        else cb({ok:true,phase:status,runId:"run1"})}
      else if(m.op==="bootstrap_failed"){failed=m.reason;status="review";cb({ok:true,phase:status,reason:failed})}
      else if(m.op==="conversation_limit"){status="stopped";cb({ok:true,phase:status,reason:"Conversation maximum length reached"})}
      else if(m.op==="stop"){status="stopped";cb({ok:true,phase:status})}
      else cb({ok:false,error:"Unsupported "+m.op});
    }
  }};
  vm.runInNewContext(script,{
    window:win,document:doc,chrome,crypto:{randomUUID:()=>"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"},location:route,
    innerWidth:1280,innerHeight:800,matchMedia:()=>({matches:false}),
    performance:{now:()=>0},Date,console,confirm:()=>true,
    getComputedStyle:()=>({visibility:"visible"}),
    MutationObserver:Observer,setInterval:(f)=>{intervals.push(f);return intervals.length},setTimeout,clearTimeout,clearInterval
  },{timeout:3000});
  return {nodes,editor,events,button:nodes.get("toggle"),
    emit(m,senderId="lc5s-test"){let reply=null;workerListener(m,{id:senderId},r=>reply=r);return reply},
    setLimit(value){limitVisible=value},
    navigate(path){route.pathname=path;route.href="https://chatgpt.com"+path;},
    releaseIntent(){assert.ok(releaseIntent);releaseIntent();},
    async setPhase(next){status=next;await intervals[1]();},
    get clicked(){return clicked},
    get submitted(){return submitted},get failed(){return failed},get runs(){return runs},
    get status(){return status}};
}
async function settle(){for(let i=0;i<8;i++)await Promise.resolve()}
test("page-invoked untrusted click cannot start a worker",async()=>{
  const h=harness();await settle();
  await h.button.onclick();await settle();
  assert.equal(h.runs,0);
  assert.equal(h.clicked,0);
  assert.equal(h.status,"idle");
});
test("navigation to Dots blocks old chat fallback and fresh toggle",async()=>{
  const h=harness();await settle();
  await h.button.onclick({isTrusted:true});await settle();
  h.editor.innerText="";
  await h.setPhase("waiting-final");
  h.navigate("/dots/account~dot");
  const result=h.emit({op:"ui_fallback_continue",chat:"account~dot",runId:"run1"});
  assert.equal(result.ok,false);
  await h.button.onclick({isTrusted:true});await settle();
  assert.equal(h.clicked,1);
  assert.equal(h.runs,1);
});
test("navigation during recorded send intent cannot click a Dot composer",async()=>{
  const h=harness({holdIntent:true});await settle();
  const pending=h.button.onclick({isTrusted:true});
  await settle();assert.deepEqual(h.events,["intent"]);
  h.navigate("/dots/account~dot");
  h.releaseIntent();await pending;await settle();
  assert.equal(h.clicked,0);
  assert.equal(h.runs,1);
});
test("ON sends exactly one continue through composer DOM and can auto-capture it",async()=>{
  const h=harness();
  await settle();
  await h.button.onclick({isTrusted:true});
  await settle();
  assert.equal(h.runs,1);
  assert.equal(h.clicked,1);
  assert.equal(h.submitted,"continue");
  assert.deepEqual(h.events,["intent","dom-click"]);
  assert.equal(h.failed,null);
});
test("ON refuses to overwrite a user's unsent draft and fails closed",async()=>{
  const h=harness({draft:"unsent user text"});
  await settle();await h.button.onclick({isTrusted:true});await settle();
  assert.equal(h.clicked,0);
  assert.equal(h.editor.innerText,"unsent user text");
  assert.equal(h.failed,null);assert.equal(h.status,"capturing");assert.match(h.button.title,/draft|composer|empty/i);
});
test("ON never sends when active generation is shown",async()=>{
  const h=harness({dropStop:true});
  await settle();await h.button.onclick({isTrusted:true});await settle();
  assert.equal(h.clicked,0);
  assert.equal(h.failed,null);assert.equal(h.status,"capturing");assert.match(h.button.title,/generating|idle|stop/i);
});

test("normal ChatGPT UI fallback clicks the composer exactly once without extra Start",async()=>{
  const h=harness();
  await settle();await h.button.onclick({isTrusted:true});await settle();
  assert.equal(h.clicked,1);
  h.editor.innerText="";
  await h.setPhase("waiting-final");
  const answer=h.emit({op:"ui_fallback_continue",chat:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",runId:"run1"});
  assert.equal(answer.ok,true);
  await settle();
  assert.equal(h.clicked,2);
  assert.equal(h.runs,1);
  assert.deepEqual(h.events,["intent","dom-click","intent","dom-click"]);
});
test("UI fallback rejects wrong chat or untrusted extension without clicking",async()=>{
  const h=harness();
  await settle();await h.button.onclick({isTrusted:true});await settle();
  h.editor.innerText="";
  const wrongChat=h.emit({op:"ui_fallback_continue",chat:"wrong-chat",runId:"run1"});
  assert.equal(wrongChat.ok,false);
  const wrongSender=h.emit({op:"ui_fallback_continue",chat:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",runId:"run1"},"another-extension");
  assert.equal(wrongSender.ok,false);
  assert.equal(h.clicked,1);
});

test("verified idle endpoint reports only a completely empty, idle ChatGPT composer",async()=>{
 const h=harness();
 await settle();await h.button.onclick({isTrusted:true});await settle();
 h.editor.innerText="";
 await h.setPhase("waiting-final");
 const idle=h.emit({op:"ui_idle_check",chat:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",runId:"run1"});
 assert.equal(idle.ok,true);
 assert.equal(idle.idle,true);
 h.editor.innerText="draft";
 const draft=h.emit({op:"ui_idle_check",chat:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",runId:"run1"});
 assert.equal(draft.idle,false);
});

test("visible maximum-length notice blocks ON without a draft or send",async()=>{
  const h=harness({full:true});await settle();await h.button.onclick({isTrusted:true});
  assert.equal(h.runs,0);assert.equal(h.clicked,0);assert.equal(h.editor.innerText,"");
  assert.match(h.button.title,/maximum length/i);
});
test("a quoted maximum-length notice is not mistaken for a site banner",async()=>{
  const h=harness({full:true,quoted:true});await settle();await h.button.onclick({isTrusted:true});
  assert.equal(h.clicked,1);
});
test("maximum-length notice during an active run stops future sends",async()=>{
  const h=harness();await settle();await h.button.onclick({isTrusted:true});
  h.setLimit(true);await h.setPhase("waiting-final");await settle();
  assert.equal(h.status,"stopped");assert.equal(h.clicked,1);
});
