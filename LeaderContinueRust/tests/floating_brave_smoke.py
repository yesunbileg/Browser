#!/usr/bin/env python3
"""Real Brave MV3 browser + synthetic composer. No authenticated account or provider traffic."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json, subprocess, time, urllib.request, websocket, base64
EXT=Path(__file__).resolve().parents[1]/'extension'
A='https://chatgpt.com/c/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
B='https://chatgpt.com/c/bbbbbbbb-cccc-dddd-eeee-ffffffffffff'
NAMES={A:'Continue chat review',B:'Memory migration'}
def html(title):
 return f'''<!doctype html><html><head><title>{title}</title></head><body><main><form data-chatgpt-composer data-composer-placement="thread"><div role="textbox" aria-label="Ask ChatGPT" contenteditable="true" style="min-height:30px"><p data-empty-paragraph="true"><br></p></div><div data-composer-attachments></div><button type="button" aria-label="Stop">Stop</button><button type="submit" aria-label="Send">Send</button></form></main><script>window.clicks=0;document.querySelector('form').addEventListener('submit',e=>{{e.preventDefault();window.clicks++}});</script></body></html>'''
class CDP:
 def __init__(self,url):
  self.ws=websocket.create_connection(url,origin='http://127.0.0.1',timeout=10);self.i=0
 def send(self,m,p):
  self.i+=1;self.ws.send(json.dumps(dict(id=self.i,method=m,params=p)));return self.i
 def call(self,m,p=None):
  key=self.send(m,p or {})
  while True:
   r=json.loads(self.ws.recv())
   if r.get('method')=='Fetch.requestPaused':
    x=r['params'];rid=x['requestId'];url=x['request']['url']
    if url in NAMES:
     self.send('Fetch.fulfillRequest',dict(requestId=rid,responseCode=200,responseHeaders=[dict(name='Content-Type',value='text/html')],body=base64.b64encode(html(NAMES[url]).encode()).decode()))
    else:self.send('Fetch.failRequest',dict(requestId=rid,errorReason='BlockedByClient'))
   if r.get('id')==key:
    if 'error' in r:raise RuntimeError(r['error'])
    return r.get('result',{})
 def eval(self,e):
  r=self.call('Runtime.evaluate',dict(expression=e,returnByValue=True))
  if 'exceptionDetails' in r:raise RuntimeError(r['exceptionDetails'])
  return r.get('result',{}).get('value')
 def wait(self,e,timeout=12):
  t=time.monotonic()+timeout
  while time.monotonic()<t:
   try:
    if self.eval(e):return
   except RuntimeError:pass
   time.sleep(.2)
  raise AssertionError(e)
with TemporaryDirectory(prefix='lc440-brave-') as profile:
 proc=subprocess.Popen(['/usr/bin/brave','--headless=new','--no-sandbox','--disable-gpu','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-first-run','--remote-debugging-port=0','--remote-allow-origins=http://127.0.0.1','--user-data-dir='+profile,'--disable-extensions-except='+str(EXT),'--load-extension='+str(EXT),'about:blank'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 links=[]
 try:
  f=Path(profile)/'DevToolsActivePort'
  for _ in range(150):
   if f.exists():break
   if proc.poll() is not None:raise RuntimeError('Brave exited')
   time.sleep(.1)
  port=int(f.read_text().splitlines()[0]);base=f'http://127.0.0.1:{port}'
  def get(path):return json.load(urllib.request.urlopen(base+path,timeout=4))
  browser=CDP(get('/json/version')['webSocketDebuggerUrl']);links.append(browser)
  def new_page(url='about:blank'):
   id=browser.call('Target.createTarget',{'url':url})['targetId']
   for _ in range(60):
    found=next((x for x in get('/json/list') if x['id']==id and x.get('webSocketDebuggerUrl')),None)
    if found:break
    time.sleep(.1)
   assert found
   c=CDP(found['webSocketDebuggerUrl']);links.append(c);return id,c
  def new_chat(url):
   id,c=new_page();c.call('Fetch.enable',dict(patterns=[dict(urlPattern='*')]))
   c.call('Page.navigate',dict(url=url));c.wait("!!document.getElementById('yesko-auto-continue')")
   return id,c
  aid,a=new_chat(A);bid,b=new_chat(B)
  root="document.getElementById('yesko-auto-continue').shadowRoot"
  toggle=root+".getElementById('toggle')"
  def trusted_toggle(c):
   hidden=c.eval(root+".getElementById('menu').hidden")
   if hidden:c.eval(root+".getElementById('trigger').click()")
   pos=c.eval("(()=>{const r="+toggle+".getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()")
   assert pos and pos['x']>0 and pos['y']>0,pos
   for kind in ('mousePressed','mouseReleased'):
    c.call('Input.dispatchMouseEvent',{'type':kind,'button':'left','clickCount':1,**pos})
   if hidden:c.eval(root+".getElementById('trigger').click()")
  for c in (a,b):
   trusted_toggle(c);c.wait(toggle+".textContent==='ON'");assert c.eval('window.clicks')==0
  root="document.getElementById('yesko-auto-continue').shadowRoot"
  b.eval(root+".getElementById('trigger').click()")
  b.wait(root+".querySelectorAll('.chatrow').length===2")
  read=f"Array.from({root}.querySelectorAll('.chatrow')).map(x=>({{name:x.querySelector('.chatname').textContent,state:x.querySelector('.chatswitch,#toggle').textContent,timer:x.querySelector('.chattime,#clock').textContent}}))"
  state=lambda: {x['name']:x['state'] for x in b.eval(read)}
  assert state()=={'Continue chat review':'ON','Memory migration':'ON'},state()
  print('PASS: floating popup itself lists two chat names and independent states',flush=True)
  def click(name,selector,real=True):
   expr=f"Array.from({root}.querySelectorAll('.chatrow')).find(x=>x.querySelector('.chatname').textContent==="+json.dumps(name)+").querySelector("+json.dumps(selector)+")"
   if not real:b.eval(expr+".click()");return
   pos=b.eval("(()=>{const r="+expr+".getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()")
   b.call('Input.dispatchMouseEvent',{'type':'mousePressed','button':'left','clickCount':1,**pos})
   b.call('Input.dispatchMouseEvent',{'type':'mouseReleased','button':'left','clickCount':1,**pos})
  click('Continue chat review','.chatswitch',False)
  time.sleep(.3);assert state()['Continue chat review']=='ON'
  print('PASS: synthetic webpage click cannot control another chat',flush=True)
  click('Continue chat review','.chatswitch')
  b.wait(f"Array.from({root}.querySelectorAll('.chatrow')).some(x=>x.querySelector('.chatname').textContent==='Continue chat review'&&x.querySelector('.chatswitch').textContent==='OFF')")
  assert state()['Memory migration']=='ON'
  print('PASS: floating popup OFF controls selected chat only',flush=True)
  click('Continue chat review','.chatswitch')
  b.wait(f"Array.from({root}.querySelectorAll('.chatrow')).some(x=>x.querySelector('.chatname').textContent==='Continue chat review'&&x.querySelector('.chatswitch').textContent==='ON')")
  print('PASS: floating popup ON controls selected chat',flush=True)
  browser.call('Target.activateTarget',{'targetId':bid})
  browser.call('Target.closeTarget',{'targetId':aid})
  b.wait(f"Array.from({root}.querySelectorAll('.chatrow')).some(x=>x.querySelector('.chatname').textContent==='Continue chat review'&&x.querySelector('.chatswitch').textContent==='PAUSED')")
  assert state()['Memory migration']=='ON'
  print('PASS: closing other chat preserves its PAUSED row',flush=True)
  click('Continue chat review','.chatremove')
  b.wait(root+".querySelectorAll('.chatrow').length===1")
  assert state()=={'Memory migration':'ON'},state()
  print('PASS: X removes only selected row',flush=True)
  click('Memory migration','#toggle')
  b.wait(toggle+".textContent==='OFF'")
  assert b.eval('window.clicks')==0
  print('PASS: current chat control; no provider traffic',flush=True)
 finally:
  for c in links:
   try:c.ws.close()
   except Exception:pass
  proc.terminate()
  try:proc.wait(timeout=5)
  except subprocess.TimeoutExpired:proc.kill();proc.wait()
