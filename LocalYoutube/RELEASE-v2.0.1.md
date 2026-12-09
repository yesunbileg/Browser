# LocalYoutube 2.0.1 — PWA-safe library

## Observations
The installed Brave 155.1.97.56 PWA process terminated with SIGTRAP on 2026-12-05 at 07:47:36 +08. The previous extension called chrome.sidePanel.open without checking display mode or window type. The recorded native stack is unsymbolized, so the exact internal Brave assertion is not established.

## Changes
- PWA/non-browser/unknown surfaces use a separate library popup, bound to the originating YouTube tab. No native side-panel open call for those surfaces.
- The normal watch-page menu verifies window type before the click to preserve the user gesture. Unknown or cold-start toolbar actions safely use the popup. A native API rejection also falls back.
- Library popup controls address the originating YouTube tab.
- Compact 324px menu, SVG format icons, rounded tabs, clearer saved and playback preference status.

## Verification
- Seven routing unit cases; JS syntax, queue and Rust unit tests.
- Disposable Brave normal window: one SIDE_PANEL context, no popup, core online.
- Disposable graphical Brave app-mode window: three consecutive library open/close cycles; unchanged document timeOrigin, readyState 4, core online. Original player Play/Pause works.
- Initial normal-window test fell back after asynchronous discovery; preflight fixed it. A rapid app test initially clicked before the menu existed; waiting for the menu passed.

## Limits
- The user's installed minimal-ui PWA was not directly exercised; standalone app-mode and surface unit cases cover the new routing. The native crash assertion is not symbolized.
- PWA fallback is a separate manager window, not an embedded native sidebar.
- Core 1.7.1 unchanged. No automatic downloads or browser modifications.
