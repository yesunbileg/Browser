#!/usr/bin/env python3
"""Clean Brave test profile. Tests the new extension without user cookies or sending messages."""
import json,subprocess,tempfile,time,urllib.request
from pathlib import Path
import websocket

EXT=Path(__file__).resolve().parents[1]/'extension'
A='https://chatgpt.com/g/g-p-11111111111111111111111111111111-agents/c/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
B='https://chatgpt.com/c/bbbbbbbb-cccc-dddd-eeee-ffffffffffff'
def cdp(ws,method,params=None,timeout=10):
    cdp.counter+=1;key=cdp.counter
    ws.send(json.dumps(dict(id=key,method=method,params=params or {})))
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        obj=json.loads(ws.recv())
        if obj.get('id')==key:
            if 'error' in obj:raise RuntimeError(str(obj['error']))
            return obj.get('result',{})
    raise TimeoutError(method)
cdp.counter=0

def evaluation(ws,expr):
    r=cdp(ws,'Runtime.evaluate',{'expression':expr,'returnByValue':True})
    if 'exceptionDetails' in r:raise RuntimeError(str(r['exceptionDetails']))
    return r.get('result',{}).get('value')

def state(ws):
    return evaluation(ws,"""(() => {
      const host=document.getElementById('yesko-auto-continue');
      const r=host?.shadowRoot;
      if(!r)return null;
      return {on:r.getElementById('toggle')?.textContent,
        clock:r.getElementById('clock')?.textContent,
        trigger:r.getElementById('trigger')?.textContent,
        capturing:host.hasAttribute('capturing'),
        slider:!!r.getElementById('interval'),
        red:getComputedStyle(r.getElementById('clock')).color,
        reason:r.getElementById('toggle')?.title||'',
        bootstrapClicks:window.__lc5BootstrapClicks||0,
        bootstrapText:window.__lc5BootstrapText||''};
    })()""")

def trusted_toggle(ws):
    root="document.getElementById('yesko-auto-continue').shadowRoot"
    evaluation(ws, "(()=>{const r="+root+";if(r.getElementById('menu').hidden)r.getElementById('trigger').click()})()")
    pos=evaluation(ws,"(()=>{const r="+root+".getElementById('toggle').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()")
    assert pos and pos['x']>0 and pos['y']>0,pos
    for kind in ('mousePressed','mouseReleased'):
        cdp(ws,'Input.dispatchMouseEvent',{'type':kind,'button':'left','clickCount':1,**pos})

with tempfile.TemporaryDirectory(prefix='yesko-5sec-smoke-',ignore_cleanup_errors=True) as profile:
    args=['/usr/bin/brave','--headless=new','--no-sandbox','--disable-gpu',
          '--no-first-run','--no-default-browser-check','--disable-background-networking',
          '--remote-debugging-port=0','--remote-allow-origins=http://127.0.0.1',
          '--user-data-dir='+profile,
          '--disable-extensions-except='+str(EXT),'--load-extension='+str(EXT),'about:blank']
    proc=subprocess.Popen(args,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    opened=[]
    try:
        portfile=Path(profile)/'DevToolsActivePort'
        for _ in range(130):
            if portfile.exists() or proc.poll() is not None:break
            time.sleep(.1)
        assert portfile.exists(),'No Brave debugging port'
        port=int(portfile.read_text().splitlines()[0])
        base='http://127.0.0.1:'+str(port)
        info=json.load(urllib.request.urlopen(base+'/json/version',timeout=4))
        ws=websocket.create_connection(info['webSocketDebuggerUrl'],origin='http://127.0.0.1',timeout=10)
        try: targets=[cdp(ws,'Target.createTarget',{'url':u})['targetId'] for u in (A,B,A)]
        finally:ws.close()
        for id in targets:
            for _ in range(120):
                items=json.load(urllib.request.urlopen(base+'/json',timeout=3))
                match=next((i for i in items if i.get('id')==id),None)
                if match and match.get('webSocketDebuggerUrl'):break
                time.sleep(.1)
            assert match and match.get('webSocketDebuggerUrl'), 'Missing tab websocket'
            page=websocket.create_connection(match['webSocketDebuggerUrl'],origin='http://127.0.0.1',timeout=10)
            opened.append(page)
            for _ in range(100):
                try:
                    if state(page):break
                except RuntimeError as e:
                    if "Cannot find default execution context" not in str(e):
                        raise
                time.sleep(.2)
            assert state(page),'Floating UserJS UI missing'
        # No logged-in ChatGPT composer exists here. Provide a synthetic
        # visible thread composer solely to exercise the actual DOM bootstrap.
        fixture = r'''(() => {
          const f=document.createElement('form');
          f.setAttribute('data-chatgpt-composer','');
          f.setAttribute('data-composer-placement','thread');
          f.style.cssText='position:fixed;top:10px;left:10px;z-index:999;width:250px;background:white;color:black';
          const e=document.createElement('div');
          e.setAttribute('role','textbox');
          e.setAttribute('aria-label','Ask ChatGPT');
          e.setAttribute('contenteditable','true');
          e.style.cssText='display:block;width:190px;min-height:32px';
          e.innerHTML='<p data-empty-paragraph="true"><br></p>';
          const attachment=document.createElement('div');
          attachment.setAttribute('data-composer-attachments','');
          const idle=document.createElement('button');
          idle.type='button';idle.setAttribute('aria-label','Start Voice');
          idle.textContent='Voice';
          const btn=document.createElement('button');
          btn.type='submit';btn.setAttribute('aria-label','Send');
          btn.textContent='Send';
          window.__lc5BootstrapClicks=0;
          btn.addEventListener('click',event=>{
            event.preventDefault();
            window.__lc5BootstrapClicks++;
            window.__lc5BootstrapText=e.innerText.trim();
          });
          f.addEventListener('submit',event=>event.preventDefault());
          f.append(e,attachment,idle,btn);
          document.body.append(f);
          return {ready:true,forms:document.querySelectorAll(
            'form[data-chatgpt-composer][data-composer-placement="thread"]').length};
        })()'''
        for i in (0,1):
            fixture_state=evaluation(opened[i],fixture)
            print('SYNTHETIC_COMPOSER_'+str(i+1),json.dumps(fixture_state))
            assert fixture_state['forms']==1
        for i in (0,1):
            trusted_toggle(opened[i])
            time.sleep(.35)
            s=state(opened[i])
            print('TAB_'+str(i+1),json.dumps(s))
            assert s['on']=='ON',s
            assert s['bootstrapClicks']==1,s
            assert s['bootstrapText']=='continue',s
            assert s['capturing'] is True,s
            assert s['clock']=='5s',s
            assert s['slider'] is False,s
            assert s['red']=='rgb(237, 69, 69)',s
        debug=websocket.create_connection(info['webSocketDebuggerUrl'],origin='http://127.0.0.1',timeout=10)
        try:
            targets=cdp(debug,'Target.getTargets').get('targetInfos',[])
            heartbeats=[{'type':v.get('type'),'url':v.get('url','').rsplit('/',1)[-1]} for v in targets if v.get('url','').endswith(('/clock.html','/ticker.js'))]
            print('CLOCK_CONTEXTS',json.dumps(heartbeats))
            assert any(v['url']=='clock.html' for v in heartbeats),'Offscreen clock document not alive'
        finally:debug.close()
        trusted_toggle(opened[2])
        time.sleep(.25)
        collision=state(opened[2])
        print('DUPLICATE_CHAT',json.dumps(collision))
        assert collision['on']=='OFF',collision
        assert 'another tab' in collision['reason'].lower(),collision
        time.sleep(5.8)
        after=[state(opened[i]) for i in (0,1)]
        print('AFTER_5_SECONDS',json.dumps(after))
        assert all(s['on']=='ON' and s['capturing'] for s in after),after
        trusted_toggle(opened[0])
        time.sleep(.3)
        assert state(opened[0])['on']=='CHECK' # UI bootstrap intent was persisted: uncertain delivery must be reviewed
        assert state(opened[1])['on']=='ON'
        print('PASS: synthetic DOM bootstrap once per chat, red timer, isolated tabs, fail-closed CHECK on Stop')
        evaluation(opened[1],"""(()=>{const n=document.createElement('div');n.setAttribute('role','alert');n.textContent="You've reached the maximum length for this conversation, but you can keep talking by starting a new chat.";n.style.cssText='position:fixed;top:100px;left:20px;background:white;color:black';document.body.append(n)})()""")
        time.sleep(2.2)
        limited=state(opened[1])
        print('CONVERSATION_LIMIT',json.dumps(limited))
        assert limited['on']=='OFF',limited
        assert 'maximum length' in limited['reason'].lower(),limited
        trusted_toggle(opened[1])
        time.sleep(.4)
        blocked=state(opened[1])
        assert blocked['on']=='OFF' and blocked['bootstrapClicks']==1,blocked
        print('PASS: synthetic terminal notice stops active run and blocks restart without sending')

    finally:
        for ws in opened:
            try:ws.close()
            except Exception:pass
        proc.terminate()
        try:proc.wait(timeout=4)
        except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=4)
