import os, tempfile, pathlib, subprocess, time, json, urllib.request, urllib.error, hashlib, signal
ROOT=pathlib.Path.home()/".local/share/localyoutube/LocalYoutube"
base=pathlib.Path(tempfile.mkdtemp(prefix="lyt-manager-qa-"))
store=base/"store";store.mkdir()
binpath=base/"bin";binpath.mkdir()
fixture=base/"fixture.m4a"
subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","sine=frequency=440:duration=8","-c:a","aac","-b:a","128k",str(fixture)],check=True)
fake=binpath/"yt-dlp"
fake.write_text("""#!/usr/bin/env python3
import os,sys,pathlib,time,subprocess
args=sys.argv[1:]
out=pathlib.Path(args[args.index('-o')+1].replace('%(ext)s','m4a'))
part=pathlib.Path(str(out)+'.part')
data=pathlib.Path(os.environ['QA_FIXTURE']).read_bytes()
out.parent.mkdir(parents=True,exist_ok=True)
n=part.stat().st_size if part.exists() else 0
child=subprocess.Popen(['sleep','90'])
(out.parent/'qa_child_pid').write_text(str(child.pid))
with part.open('ab',buffering=0) as f:
 while n<len(data):
  chunk=data[n:n+2048];f.write(chunk);n+=len(chunk)
  print(f'LYT:{n}/{len(data)}|20480|{max(0,(len(data)-n)//20480)}|none|aac',flush=True)
  time.sleep(.10)
child.terminate();child.wait()
part.rename(out)
""");fake.chmod(0o755)
env=os.environ.copy();env.update(LYT_PORT="47863",LYT_DIR=str(store),QA_FIXTURE=str(fixture),PATH=str(binpath)+":"+env["PATH"])
headers={"Origin":"chrome-extension://hobbnbffaceldfpanemlddgdcgclbced","X-LocalYoutube":"1"}
def api(path,auth=True):
 req=urllib.request.Request("http://127.0.0.1:47863"+path,headers=headers if auth else {},method="POST")
 try:
  with urllib.request.urlopen(req,timeout=4) as r:return r.read().decode()
 except urllib.error.HTTPError as e:return str(e.code)
def wait(pred,secs=12):
 start=time.monotonic()
 while time.monotonic()-start<secs:
  v=pred()
  if v:return v
  time.sleep(.05)
 raise AssertionError("timeout")
def start():
 p=subprocess.Popen([str(ROOT/"core/target/release/localyoutube")],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
 def ok():
  try:return api("/health")=="ok"
  except Exception:return False
 wait(ok);return p
def stop(p):
 p.terminate();p.wait(timeout=4)
def state(id):return api("/st/"+id+"/a")
def active():return json.loads(api("/jobs"))
def part(id):return store/id/"a/media.m4a.part"
def pid_dead(pid):
 try:return pathlib.Path(f"/proc/{pid}/stat").read_text().split(") ")[1].split()[0]=="Z"
 except FileNotFoundError:return True
p=start()
try:
 assert api("/health",False)=="403"
 assert api("/limit/1")=="ok"
 ids=["QAfixture01","QAfixture02","QAfixture03"]
 a,b,c=ids
 assert api("/dl/"+a+"/a").startswith("downloading")
 assert api("/dl/"+b+"/a")=="queued"
 assert api("/dl/"+c+"/a")=="queued"
 assert active()["active"]==1 and active()["queued"]==2
 assert api("/dl/"+a+"/a").startswith("downloading")
 wait(lambda:part(a).exists() and part(a).stat().st_size>=4096)
 assert api("/ctl/"+c+"/a/stop").startswith("stopped")
 assert active()["queued"]==1
 childpid=int((store/a/"a/qa_child_pid").read_text())
 assert api("/ctl/"+a+"/a/pause")=="pausing"
 wait(lambda:state(a).startswith("paused"))
 n=part(a).stat().st_size
 wait(lambda:pid_dead(childpid))
 time.sleep(.3);assert part(a).stat().st_size==n
 assert state(b).startswith("downloading")
 print("PASS pause stops actual child group, preserves",n,"bytes; FIFO queue")
 assert api("/all/stop")=="ok"
 wait(lambda:active()["active"]==0)
 assert active()["queued"]==0 and state(b).startswith("stopped")
 assert api("/ctl/"+b+"/a/cancel")=="idle"
 assert not part(b).exists()
 print("PASS stop all; delete partial; saved files protected")
 assert api("/dl/"+a+"/a").startswith("downloading")
 wait(lambda:state(a)=="done",secs=20)
 media=store/a/"a/media.m4a"
 assert media.read_bytes()==fixture.read_bytes()
 assert api("/ctl/"+a+"/a/cancel").startswith("error")
 print("PASS resumed bytes match fixture SHA256",hashlib.sha256(media.read_bytes()).hexdigest())
 lib=json.loads(api("/library"));assert len(lib["files"])==1 and lib["uniqueBytes"]==fixture.stat().st_size
 print("PASS library size and format")
 assert api("/dl/"+b+"/a").startswith("downloading")
 wait(lambda:part(b).exists() and part(b).stat().st_size>=4096)
 api("/all/pause");wait(lambda:active()["active"]==0)
 n=part(b).stat().st_size
 stop(p);p=start()
 assert active()["limit"]==1 and active()["active"]==0 and active()["queued"]==0
 assert state(b).startswith("paused")
 time.sleep(.4);assert part(b).stat().st_size==n
 print("PASS persisted limit, partial recovery, no automatic resume")
 # Range served only for completed fixture
 token=json.loads(api("/has/"+a))["token"]
 r=urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:47863/m/"+token+"/"+a+"/a",headers={"Range":"bytes=0-99"}))
 assert r.status==206 and r.read()==fixture.read_bytes()[:100]
 print("PASS range streaming")
finally:
 try:api("/all/stop");wait(lambda:active()["active"]==0,secs=4)
 except Exception:pass
 if p.poll() is None:stop(p)
 print("QA workspace:",base)
