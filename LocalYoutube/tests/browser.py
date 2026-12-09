import pathlib,tempfile,subprocess,time,signal,os,json,urllib.request,websocket,shutil
r=pathlib.Path(__file__).resolve().parents[1]
p=pathlib.Path(tempfile.mkdtemp(prefix='ly-browser-'))
host=pathlib.Path.home()/'.config/BraveSoftware/Brave-Browser/NativeMessagingHosts/localyoutube.manual_cache.json'
(p/'NativeMessagingHosts').mkdir();shutil.copy(host,p/'NativeMessagingHosts'/host.name)
fixture=r/'cache/YE7VzlLtp-4.mp4'
assert not fixture.exists(), 'Refusing to replace actual cached video'
subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','12','-c:v','libx264','-c:a','aac','-y',str(fixture)],check=True)
f=(p/'log').open('w')
proc=subprocess.Popen(['/opt/brave-bin/brave','--headless=new','--user-data-dir='+str(p),'--remote-debugging-port=0','--no-first-run','--no-default-browser-check','--disable-background-networking','--autoplay-policy=no-user-gesture-required','--load-extension='+str(r/'extension')],stdout=f,stderr=f,start_new_session=True)
try:
 for i in range(40):
  if (p/'DevToolsActivePort').exists():break
  time.sleep(.25)
 port=(p/'DevToolsActivePort').read_text().splitlines()[0]
 pages=json.load(urllib.request.urlopen('http://127.0.0.1:'+port+'/json/list',timeout=3));w=websocket.create_connection(next(x for x in pages if x['type']=='page')['webSocketDebuggerUrl'],timeout=10,suppress_origin=True);n=0
 def c(method,params={}):
  global n
  n+=1;w.send(json.dumps(dict(id=n,method=method,params=params)))
  while True:
   x=json.loads(w.recv())
   if x.get('id')==n:return x
 def ev(e):return c('Runtime.evaluate',dict(expression=e,returnByValue=True,awaitPromise=True)).get('result',{}).get('result',{}).get('value')
 c('Page.navigate',{'url':'https://www.youtube.com/watch?v=YE7VzlLtp-4'})
 for i in range(18):
  time.sleep(1)
  x=ev("(()=>{let v=document.querySelector('#movie_player video');return {ui:document.querySelector('#ly-manual-cache')?.innerText,src:v?.currentSrc,t:v?.currentTime,duration:v?.duration,paused:v?.paused}})()")
  if x and x.get('ui'):print('STATE',x,flush=True)
  if x and 'LOCAL' in (x.get('ui') or '') and x.get('t',0)>0:break
 assert x and 'LOCAL' in (x.get('ui') or '') and abs(x.get('duration',0)-12)<.2 and x.get('t',0)>0, x
 print('PASS automatic cache playback without click',flush=True)
 c('Page.navigate',{'url':'https://www.youtube.com/watch?v=aqz-KE-bpKQ'})
 for i in range(15):
  time.sleep(1);x=ev("document.querySelector('#ly-manual-cache')?.innerText")
  if x and 'Not saved' in x:break
 print('MISS',x,flush=True);assert x and 'Not saved' in x
 assert not (r/'cache/aqz-KE-bpKQ.mp4').exists()
 print('PASS cache miss never downloads',flush=True)
 w.close()
finally:
 try:os.killpg(proc.pid,signal.SIGTERM);proc.wait(timeout=3)
 except Exception:pass
 f.close();fixture.unlink(missing_ok=True)
 print('TEST_LOG',p/'log',flush=True)
