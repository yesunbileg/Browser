#!/usr/bin/python
import base64,json,os,pathlib,re,struct,subprocess,sys,tempfile
ROOT=pathlib.Path(__file__).resolve().parent
CACHE=ROOT/'cache'
LIMIT=128*1024*1024
CHUNK=384*1024
DOWNLOADER=pathlib.Path.home()/'.local/bin/yt-dlp'
def path_for(vid):
    if not isinstance(vid,str) or not re.fullmatch(r'[A-Za-z0-9_-]{11}',vid): raise ValueError('Invalid video ID')
    return CACHE/(vid+'.mp4')
def info(p):
    if not p.is_file() or p.is_symlink(): return {'cached':False}
    n=p.stat().st_size
    if not 0<n<=LIMIT: raise ValueError('Invalid cache size')
    return {'cached':True,'size':n,'mime':'video/mp4'}
def handle(m):
    op=m.get('op'); p=path_for(m.get('videoId'))
    if op=='lookup': return info(p)
    if op=='chunk':
        off=m.get('offset')
        if type(off) is not int or off<0 or not info(p)['cached']: raise ValueError('Invalid chunk request')
        with p.open('rb') as f:
            f.seek(off); data=f.read(CHUNK)
        return {'data':base64.b64encode(data).decode(),'offset':off}
    if op=='download':
        if m.get('authorized') is not True: raise ValueError('Download permission not confirmed')
        if info(p)['cached']: return info(p)
        with tempfile.TemporaryDirectory(prefix='.download-',dir=CACHE) as t:
            out=pathlib.Path(t)/'media.mp4'
            cmd=[str(DOWNLOADER),'--ignore-config','--no-playlist','--no-progress','--socket-timeout','15','--retries','1','--max-filesize','128M','-f','bv*[height<=480][ext=mp4]+ba[ext=m4a]/b[height<=480][ext=mp4]','--merge-output-format','mp4','-o',str(out),'--','https://www.youtube.com/watch?v='+m['videoId']]
            result=subprocess.run(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True,timeout=600)
            if result.returncode or not out.is_file(): raise RuntimeError('Download failed: '+result.stderr[-1000:].strip())
            if not 0<out.stat().st_size<=LIMIT: raise ValueError('File exceeds cache limit')
            probe=subprocess.run(['/usr/bin/ffprobe','-v','error','-show_entries','stream=codec_type','-of','json',str(out)],capture_output=True,text=True,timeout=20,check=True)
            if not json.loads(probe.stdout).get('streams'): raise ValueError('No playable streams')
            os.replace(out,p)
        return info(p)
    raise ValueError('Unsupported operation')
def send(obj):
    b=json.dumps(obj,separators=(',',':')).encode()
    sys.stdout.buffer.write(struct.pack('=I',len(b))+b);sys.stdout.buffer.flush()
def main():
    CACHE.mkdir(mode=0o700,exist_ok=True)
    while True:
        h=sys.stdin.buffer.read(4)
        if len(h)!=4:return
        n=struct.unpack('=I',h)[0]
        if n>65536:return
        m=None
        try:
            m=json.loads(sys.stdin.buffer.read(n))
            send({'id':m.get('id'),'ok':True,**handle(m)})
        except Exception as e:
            send({'id':m.get('id') if isinstance(m,dict) else None,'ok':False,'error':str(e)[:1500]})
if __name__=='__main__':main()
