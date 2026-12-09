from pathlib import Path
from datetime import datetime,timezone
import hashlib,os,shutil,tempfile,zipfile,json
base=Path('/mnt/work/PROJECTS/Browser.JS')
project=base/'LeaderContinue5s'
source=project/'extension'
legacy=base/'LeaderContinueRust'
installed=legacy/'extension'
assert source.is_dir() and installed.is_dir()
data=json.loads((source/'manifest.json').read_text())
assert data['version']=='4.1.0'
files={p.name:p for p in source.iterdir() if p.is_file()}
required={'manifest.json','background.mjs','content.js','core.mjs','protocol.mjs','pow.mjs','clock.html','clock.js','ticker.js'}
assert set(files)==required
backup=legacy/('backup-before-v4-1-dom-bootstrap-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
assert not backup.exists()
shutil.copytree(installed,backup)
for name in ('README.md','TEST_RESULTS.md'):
 file=legacy/name
 if file.is_file():shutil.copy2(file,backup/('previous-'+name))
for name,p in sorted(files.items(),key=lambda pair:pair[0]=='manifest.json'):
 fd,tmp=tempfile.mkstemp(prefix='.stage-bootstrap-',dir=installed)
 try:
  with os.fdopen(fd,'wb') as f:f.write(p.read_bytes());f.flush();os.fsync(f.fileno())
  os.chmod(tmp,p.stat().st_mode&0o777)
  os.replace(tmp,installed/name)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
for file in installed.iterdir():
 if file.is_file() and file.name not in files:
  file.unlink()
for name,p in files.items():
 assert hashlib.sha256(p.read_bytes()).digest()==hashlib.sha256((installed/name).read_bytes()).digest()
for name in ('README.md','TEST_RESULTS.md'):
 shutil.copy2(project/name,legacy/name)
archive=base/'LeaderAutoContinue5s-v4.1.0.zip'
assert not archive.exists()
pack=[*sorted(source.iterdir()),project/'README.md',project/'TEST_RESULTS.md',
 *sorted((project/'tests').glob('*')),
 project/'docs/superpowers/specs/2026-12-07-leader-continue-5s-design.md',
 project/'docs/superpowers/plans/2026-12-07-leader-continue-5s.md']
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
 for p in pack:
  if p.is_file():z.write(p,p.relative_to(project))
with zipfile.ZipFile(archive) as z:
 assert z.testzip() is None
 assert 'extension/manifest.json' in z.namelist()
print('INSTALLED_SOURCE',installed)
print('VERSION',data['version'])
print('BACKUP',backup)
print('ZIP',archive)
print('ZIP_BYTES',archive.stat().st_size)
print('ZIP_SHA256',hashlib.sha256(archive.read_bytes()).hexdigest())
print('ACTIVE_FILES',','.join(sorted(files)))
