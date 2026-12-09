from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension/content.js')
s=p.read_text()
old="const phases=new Set(['capturing','waiting-final','preparing','submitting','verifying']);"
new="const phases=new Set(['capturing','bootstrap-sending','waiting-final','preparing','submitting','verifying']);"
assert old in s;s=s.replace(old,new,1)
old="host.toggleAttribute('capturing',phase==='capturing');"
new="host.toggleAttribute('capturing',phase==='capturing'||phase==='bootstrap-sending');"
assert old in s;s=s.replace(old,new,1)
old='''      button.click(); // one UI click only; webRequest captures the genuine request.'''
new='''      // Persist the first send intent BEFORE clicking the actual ChatGPT Send.
      // A tab crash between clicking and request capture must never auto-replay.
      const intent=await send('bootstrap_submit_intent',{runId});
      if(!intent?.ok||intent.phase!=="bootstrap-sending"){
        await fail('Unable to record initial send intent; no message sent');
        return;
      }
      if(epoch!==startedEpoch||!active)return;
      apply(intent);
      button.click(); // one UI click only; webRequest captures the genuine request.'''
assert old in s;s=s.replace(old,new,1)
p.write_text(s)
print('Content script persists UI-send intent before one click; capture stays red')
q=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/tests/dom-bootstrap.test.mjs')
t=q.read_text()
old='''  let clicked=0,submitted="",failed=null,status="idle",runs=0;'''
new='''  let clicked=0,submitted="",failed=null,status="idle",runs=0;
  const events=[];'''
assert old in t;t=t.replace(old,new,1)
old='''  btn.click=()=>{clicked++;submitted=editor.innerText;status="waiting-final"};'''
new='''  btn.click=()=>{events.push("dom-click");clicked++;submitted=editor.innerText;status="waiting-final"};'''
assert old in t;t=t.replace(old,new,1)
old='''      else if(m.op==="bootstrap_failed"){failed=m.reason;status="review";cb({ok:true,phase:status,reason:failed})}'''
new='''      else if(m.op==="bootstrap_submit_intent"){events.push("intent");
        status="bootstrap-sending";cb({ok:true,phase:status,runId:"run1"})}
      else if(m.op==="bootstrap_failed"){failed=m.reason;status="review";cb({ok:true,phase:status,reason:failed})}'''
assert old in t;t=t.replace(old,new,1)
old='''  return {nodes,editor,button:nodes.get("toggle"),get clicked(){return clicked},'''
new='''  return {nodes,editor,events,button:nodes.get("toggle"),get clicked(){return clicked},'''
assert old in t;t=t.replace(old,new,1)
old='''  assert.equal(h.submitted,"continue");
  assert.equal(h.failed,null);'''
new='''  assert.equal(h.submitted,"continue");
  assert.deepEqual(h.events,["intent","dom-click"]);
  assert.equal(h.failed,null);'''
assert old in t;t=t.replace(old,new,1)
q.write_text(t)
print('UI tests now assert persisted intent happens before DOM click')
