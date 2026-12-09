# LocalYoutube v2.0.0

Extension 2.0.0; existing core 1.7.1 retained.

## Changes
- Compact split action, separate Download and Playback panels, actual player status, available local formats only, stage progress and sidebar shortcut.
- Grouped media library, format chips, bulk selection and grouped playlist reorder.
- Sidebar player controls and session-local queue with sequential navigation, shuffle and repeat.
- Scoped mutation observation and incremental job updates. No new runtime dependency.

## Verification
- Rust: 6 tests, formatting, Clippy; JS syntax and queue unit tests.
- Isolated download-manager fixture: process-group pause/stop, FIFO, resume SHA256, partial deletion, restart recovery, range streaming.
- Disposable Brave with authorized sample: 1440/1100/850px viewports, 81px compact action, split menu, saved-only playback, local Audio readyState 4, native side panel, grouped library and bulk selection, native Play/Pause, volume and loop controls.
- One repeat test initially failed local playback with readyState 0; reloading after setting test-only loopback permission passed. No real user browser permission changed.

## Limits
- Real PWA, full theater regression, multi-track shuffle/repeat/automatic advance and grouped-UI bulk deletion are not exhaustively tested. Queue logic has unit coverage; queue exists while sidebar is open.
- Old saved entries without recorded title/cover metadata still show IDs or icon placeholders.
- Core and existing media unchanged. No auto-download. Use only authorized media.
