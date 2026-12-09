# Extensions Reloader (Fixed)

Installed unpacked source: `extension/`. Brave extension ID on this machine:
`hadeabikklmclilacgacokopdmbfdhbp`.

## Normal reload (scripts only)
- Toolbar button / Alt+Shift+R: reload all other enabled unpacked extensions.
- Targeted: `http://reload.extensions/?id=EXTENSION_ID`
- Mechanism: disable, wait 120 ms, enable. If an error interrupts the
  sequence, it attempts to restore the enabled state.
- This does **not** reliably re-read a changed `manifest.json`.

## Verified Full Reload (manifest + scripts)
- Open **Brave → Extensions Reloader (Fixed) → Options**.
- Select an unpacked extension and click **Full Reload selected extension**.
- Alternatively: `http://reload.extensions/?id=EXTENSION_ID&full=1`.
- Full Reload only succeeds automatically for extensions with the opt-in
  `extensions-reloader-full-v1` external message protocol. The target calls
  `chrome.runtime.reload()` on *itself* and the reloader waits for a new
  service-worker instance token; result includes before/after manifest versions.
- **Leader Auto Continue — 5s** supports this protocol on this computer.
- For a target without that protocol, the Fixed Reloader **does not** silently
  downgrade to disable/enable or claim success. It opens
  `chrome://extensions/?id=EXTENSION_ID`, where the user must click the
  browser's real Reload button.
- Plain third-party extensions cannot invoke `chrome.developerPrivate.reload`
  on other extensions. Chrome DevTools MCP's extension tools require their own
  appropriately configured browser session and do not automatically operate on
  an arbitrary existing Brave profile. Do not promise universal Full Reload.

## Evidence (2026-12-07, this machine)
- Synthetic regression suite: 22/22 tests passing.
- User's live Brave: installed Leader Full Reload returned a new worker token.
- Temporary Leader manifest version **4.7.2 → 4.7.3** was picked up by Full Reload.
- Restoring the file and Full Reload again returned **4.7.3 → 4.7.2**.
- No ZIP or duplicate project is necessary.
