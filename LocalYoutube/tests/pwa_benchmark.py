import pathlib,tempfile,subprocess,time,os,signal,json,urllib.request,websocket
p=pathlib.Path(tempfile.mkdtemp(prefix='yt-pwa-bench-'));f=(p/'log').open('w')
proc=subprocess.Popen(['/opt/brave-bin/brave','--user-data-dir='+str(p),'--remote-debugging-port=0','--no-first-run','--no-default-browser-check','--disable-background-networking','--app=https://www.youtube.com/results?search_query=blender+open+movies'],stdout=f,stderr=f,start_new_session=True)
def snap():
 rows=subprocess.check_output(['ps','-eo','pid=,ppid='],text=True);pairs=[tuple(map(int,l.split())) for l in rows.splitlines()];ids={proc.pid}
 while True:
  add={a for a,b in pairs if b in ids}-ids
  if not add:break
  ids|=add
 out={}
 for pid in ids:
  try:
   z=pathlib.Path(f'/proc/{pid}/stat').read_text().rsplit(')',1)[1].split();out[pid]=(int(z[11])+int(z[12]),int(next(l.split()[1] for l in pathlib.Path(f'/proc/{pid}/smaps_rollup').read_text().splitlines() if l.startswith('Pss:'))))
  except (OSError,StopIteration):pass
 return out
def measure():
 a=snap();t=time.monotonic();time.sleep(6);b=snap();dt=time.monotonic()-t
 return dict(pss_mib=round(sum(v[1] for v in b.values())/1024,1),cpu_core_pct=round(sum(max(0,v[0]-a.get(k,(v[0],0))[0]) for k,v in b.items())/os.sysconf('SC_CLK_TCK')/dt*100,1),processes=len(b))
try:
 for i in range(60):
  if (p/'DevToolsActivePort').exists():break
  time.sleep(.25)
 port=(p/'DevToolsActivePort').read_text().splitlines()[0]
 def get():return json.load(urllib.request.urlopen('http://127.0.0.1:'+port+'/json/list',timeout=3))
 for i in range(30):
  pages=[x for x in get() if x['type']=='page' and 'youtube.com' in x.get('url','')]
  if pages:break
  time.sleep(.5)
 if not pages:pages=[x for x in get() if x['type']=='page']
 w=websocket.create_connection(pages[0]['webSocketDebuggerUrl'],timeout=10,suppress_origin=True);n=0
 def c(method,params={}):
  global n
  n+=1;w.send(json.dumps(dict(id=n,method=method,params=params)))
  while True:
   x=json.loads(w.recv())
   if x.get('id')==n:return x
 def ev(e):return c('Runtime.evaluate',dict(expression=e,returnByValue=True,userGesture=True)).get('result',{}).get('result',{}).get('value')
 c('Page.navigate',{'url':'https://www.youtube.com/results?search_query=blender+open+movies'})
 for i in range(40):
  time.sleep(.75);x=ev("({title:document.title,results:document.querySelectorAll('ytd-video-renderer').length})")
  if x and x.get('results',0)>0:break
 print('SEARCH_STATE',x,flush=True)
 if x and x.get('results',0)>0:
  time.sleep(8);print('SEARCH',measure(),flush=True)
 c('Page.navigate',{'url':'https://www.youtube.com/watch?v=aqz-KE-bpKQ'})
 for i in range(30):
  time.sleep(.75);x=ev("(()=>{let v=document.querySelector('#movie_player video');return {t:v?.currentTime,w:v?.videoWidth,h:v?.videoHeight}})()")
  if x and x.get('t',0)>1:break
 print('INITIAL',x,flush=True)
 print('SET',ev("(()=>{let p=document.querySelector('#movie_player');p?.setPlaybackQualityRange?.('hd1080','hd1080');p?.setPlaybackQuality?.('hd1080');return p?.getPlaybackQuality?.()})()"),flush=True)
 for i in range(30):
  time.sleep(.75);x=ev("(()=>{let v=document.querySelector('#movie_player video');return {t:v?.currentTime,w:v?.videoWidth,h:v?.videoHeight,paused:v?.paused}})()")
  if x and x.get('h')==1080 and not x.get('paused'):break
 print('PLAY_STATE',x,flush=True)
 if x and x.get('h')==1080:
  time.sleep(4);print('PLAY_1080',measure(),flush=True);print('AFTER',ev("(()=>{let v=document.querySelector('#movie_player video');return {t:v?.currentTime,w:v?.videoWidth,h:v?.videoHeight,paused:v?.paused}})()"),flush=True)
 w.close()
finally:
 try:os.killpg(proc.pid,signal.SIGTERM);proc.wait(timeout=3)
 except Exception:pass
 f.close()