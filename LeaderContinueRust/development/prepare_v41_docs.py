from pathlib import Path
import json
root=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s')
p=root/'extension/manifest.json'
m=json.loads(p.read_text())
assert m['version']=='4.0.0'
m['version']='4.1.0'
m['description']='ON sends one continue through ChatGPT DOM and auto-captures its request; then direct HTTPS/PoW, final-aware 5s loop, per-tab.'
p.write_text(json.dumps(m,indent=2,ensure_ascii=False)+'\n')
readme="""# Leader Auto Continue 5s v4.1.0

Standalone Brave MV3 extension. Original UserJS v2.6 floating UI: draggable, dark mode, ON/OFF and clock. No slider, API key, model selector, OmniMCP bridge or native host.

## Use
1. Open an existing signed-in ChatGPT conversation; click floating ↻ and ON.
2. The extension checks the visible thread composer is empty, idle and attachment-free. It inserts the text continue and clicks the real ChatGPT Send button ONCE.
3. First-send intent is persisted before click. Timer is red during automatic capture. The genuine outgoing browser request supplies the request template, PoW profile and exact user message ID.
4. Capture success restores the normal timer color. The extension waits for a fully completed assistant reply attached to that user message ID; an older reply cannot start a new timer.
5. Completed reply WITH text: schedule next continue after five seconds via background HTTPS and fresh PoW. Completed reply WITHOUT text: STOP. Pending and ambiguous replies never trigger continue.

If the composer has a draft or attachment, or generation is ongoing, no text is inserted. A failed UI bootstrap results in CHECK. If a potentially sent UI message was not captured within 25 seconds, CHECK prevents blind replay. A tab closed during an uncertain send leaves a review tombstone blocking same-chat duplicates; after inspecting the chat, the user may explicitly clear CHECK from a tab on that same conversation.

Every tab has independent capture/timer/ON-OFF state; the same conversation cannot run in two tabs simultaneously.

## Update
Installed unpacked extension source: /mnt/work/PROJECTS/Browser.JS/LeaderContinueRust/extension
Separate project source: /mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension
Open brave://extensions, Reload Leader Auto Continue, then refresh the ChatGPT tab. Disable older overlapping Violentmonkey UserJS.

## Verification and limitations
Node automated tests: 28 PASS, 0 FAIL. A clean signed-out Brave profile confirmed that ON clicks a synthetic ChatGPT composer exactly once on each of two independent tabs; capture timer is red; no slider; offscreen clock exists; duplicate same-chat tab is rejected. Stop during uncertain delivery shows CHECK.

The browser test uses a SYNTHETIC composer. The real authenticated ChatGPT private HTTPS, PoW, and SSE flow has NOT been verified live. Browser sleep/service-worker suspension may delay the five-second target, so it is best effort, not hard real-time. Rust/WASM is not used in this self-contained JavaScript implementation.
"""
(root/'README.md').write_text(readme)
report="""# Leader Auto Continue v4.1.0 Verification

28/28 Node tests PASS; JS syntax PASS.

Tests cover first UI DOM continue once, draft and generating safeguards; initial UI-send intent before click; matching user ID capture; old final cannot schedule a duplicate; finished nonempty reply then five-second delay; finished empty reply STOP; mocked direct HTTPS/PoW and SSE verification; tab isolation; uncertain send on tab close/navigation with explicit CHECK reset; 25s missing-capture fail-closed; fallback alarm safety.

Headless Brave clean-profile browser smoke: PASS. Synthetic composer receives one continue click on each of two tabs, red 5s capture, same-chat duplicate rejection, offscreen clock, no additional click after >5 seconds without a captured request.

NOT VERIFIED: Real authenticated ChatGPT POST/PoW/stream end-to-end; five-second hard real-time under browser suspension. No native host, API key or Rust/WASM.
"""
(root/'TEST_RESULTS.md').write_text(report)
spec=root/'docs/superpowers/specs/2026-12-07-leader-continue-5s-design.md'
spec.write_text(spec.read_text()+"""
## v4.1.0 workflow change
ON automatically sends the initial continue through the real ChatGPT thread composer after durably persisting a UI-send intent. The extension captures the genuine request and matches the resulting assistant final to that user message ID, not an older reply. Later continues use background HTTPS/PoW. Missing capture within 25s triggers REVIEW, never automatic replay. Synthetic browser UI tests do not prove real authenticated ChatGPT POST success.
""")
print('Prepared v4.1.0 manifest and release docs')
