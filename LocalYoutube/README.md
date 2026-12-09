# LocalYoutube

Linux local-media companion for Brave / YouTube, with a Rust loopback core and a Manifest V3 extension. Use only media you own or are authorized to save.

- Extension 2.0.1; core 1.7.1.
- Manual downloads, queue, playback format selection, library and native browser side panel.
- Original YouTube player. Compact split action and separate download/playback tabs.
- Grouped library with exact-format selection.
- Sidebar queue controls, volume and repeat; queue is session-local and starts on explicit library selection.
- Source-derived Brave Leo UI tokens and original icons: see extension/brave-leo/SOURCE.json and LICENSE.md.

## Development

Requires Rust 1.89 or newer, yt-dlp and FFmpeg on Linux.

```sh
cd core
cargo test
cargo build --release
```

The core listens on loopback port 47862 by default. Start the binary and load the extension directory as an unpacked extension in Brave. LYT_DIR and LYT_PORT override storage and port for developer tests; the extension must use the matching port.

The tests directory contains environment-specific integration/QA scripts, not portable CI tests. The full Leo component library is not bundled. PWA compatibility is not exhaustively verified.

Downloaded media, browser profiles, credentials and compiled binaries are excluded.
