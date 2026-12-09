from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import hashlib, json, shutil
base=Path("/mnt/work/PROJECTS/Browser.JS")
root=base/"LeaderContinue5s"
source=root/"extension"
installed=base/"LeaderContinueRust/extension"
version=json.loads((source/"manifest.json").read_text())["version"]
assert version=="4.2.1"
assert json.loads((installed/"manifest.json").read_text())["version"]==version
assert sorted(f.name for f in source.iterdir() if f.is_file())==sorted(f.name for f in installed.iterdir() if f.is_file())
for file in source.iterdir():
 if file.is_file():
  assert hashlib.sha256(file.read_bytes()).digest()==hashlib.sha256((installed/file.name).read_bytes()).digest()

readme="""# Leader Auto Continue 5s — Brave v4.2.1

Standalone Brave MV3 extension. Original floating UserJS v2.6 layout, drag and dark-mode controls; fixed five-second target and no slider. No separate API key or native host.

## How it works
On an existing ChatGPT conversation, click the floating ↻ and ON. The extension first checks that the ChatGPT thread composer is empty, attachment-free and idle. It inserts the message continue and clicks the real ChatGPT Send button exactly once. Its clock is red while it automatically captures the legitimate browser request and required profile; successful capture restores the normal color.

A confirmed completed assistant final with text starts a five-second wait. When the server permits direct HTTPS + issued PoW, the background engine handles the next turn. When the server requires Turnstile, the extension does not bypass verification: it asks the ordinary ChatGPT UI to send the next continue through the site's own supported workflow.

When the verified user turn finishes with no visible text, STOP automatically. An HTTP-200 streaming request that later aborts is not assumed to be a failure until the extension checks the actual stored response. If a blank response has no final message, the extension checks the exact user turn and visible ChatGPT idle state before stopping. Ambiguous results fail closed with CHECK, never automatic replay.

Each tab has an independent ON/OFF state, timer and capture. The same conversation cannot be active in two tabs. Drafts and attachments are never overwritten. The browser may throttle or suspend an offscreen worker, so the five-second goal is best-effort, not a real-time guarantee.

## Files and updating
Installed source: /mnt/work/PROJECTS/Browser.JS/LeaderContinueRust/extension
Master source and tests: /mnt/work/PROJECTS/Browser.JS/LeaderContinue5s
In brave://extensions, Reload Leader Auto Continue if its version is stale. Refresh existing ChatGPT tabs to load the new content script. Disable the old separate UserJS to avoid duplicate panels.

## Verification and limitations
Node automated tests: 46 PASS, 0 FAIL. Clean-profile Brave tests: two isolated tabs, red capture and first UI send, duplicate guard, and uncertain-state protection PASS.

Authenticated Playwriter test in real Brave: first continue yielded QA_FIRST; an automatically scheduled second continue was sent by first-party UI fallback after server-required Turnstile; the completed blank second response made the extension OFF with reason: Completed ChatGPT UI reply had no visible text. Exactly two genuine continue POSTs, no third. Initial-to-second POST difference was about 13.3 seconds including first response generation.

Successful raw background POST under server Turnstile has NOT been verified; the site's ordinary UI fallback is the live-confirmed solution. The private ChatGPT routes and DOM selectors may change. Additional human verification is never bypassed.
"""
report="""# Leader Auto Continue 5s v4.2.1 — Test Evidence

Date: 2026-12-07. Real browser: user-owned authenticated Brave via Playwriter 0.12.0, direct CDP.

Automated Node tests: 46 PASS, 0 FAIL, 0 SKIP.
JavaScript syntax checks: PASS.
Headless Brave isolated-profile smoke tests: PASS.

Real first-party ChatGPT observations:
- Real conversation GET is /backend-api/conversations/{id} (plural), and successful response uses chronological messages, not legacy mapping. Patched both.
- First ON inserted one continue into the normal ChatGPT composer; first response contained QA_FIRST.
- Sentinel chat-requirements/prepare reported turnstile.required and proof-of-work required. No token bypass attempted.
- Safe fallback used the normal website UI to send the second continue automatically. Two real POSTs recorded, about 13,308ms apart including response generation.
- Blank second response appeared as finished reasoning_recap without a textual final. Browser eventually showed OFF, reason Completed ChatGPT UI reply had no visible text. No third continue.
- Browser occasionally emitted a stream error after HTTP200. Fixed false CHECK by verifying the same user turn against stored conversation; when no textual final exists, site UI idle state is additionally checked before STOP.

Safety: no unauthorized API key, no forged site verification, no automatic duplicate uncertain POST, explicit CHECK reset; state per tab.
Limitation: direct raw HTTPS under Turnstile not live-successful; the first-party UI fallback is the verified path. Five-second scheduling may be delayed by browser suspension.
"""
(root/"README.md").write_text(readme)
(root/"TEST_RESULTS.md").write_text(report)
for name in ("README.md","TEST_RESULTS.md"):
 shutil.copy2(root/name,base/"LeaderContinueRust"/name)
zip_path=base/"LeaderAutoContinue5s-v4.2.1.zip"
assert not zip_path.exists()
entries=[*sorted(f for f in source.iterdir() if f.is_file()),root/"README.md",root/"TEST_RESULTS.md",*sorted(f for f in (root/"tests").iterdir() if f.is_file()),*sorted((root/"docs/superpowers/specs").glob("*.md")),*sorted((root/"docs/superpowers/plans").glob("*.md"))]
with ZipFile(zip_path,"w",ZIP_DEFLATED) as z:
 for entry in entries:
  z.write(entry,entry.relative_to(root))
with ZipFile(zip_path) as z:
 assert z.testzip() is None
 assert "extension/manifest.json" in z.namelist()
print("VERSION",version)
print("ACTIVE",installed)
print("ZIP",zip_path)
print("ZIP_BYTES",zip_path.stat().st_size)
print("ZIP_SHA256",hashlib.sha256(zip_path.read_bytes()).hexdigest())
print("FILES",len(entries))
print("PARITY PASS")
