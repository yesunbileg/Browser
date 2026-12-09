# Leader Auto Continue 5s Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** Ship a direct-HTTPS Brave extension with five-second completion-aware continuation, auto capture, per-tab isolation, and original UserJS UI without a slider.

**Architecture:** Service worker owns per-tab state, request profile capture, challenge PoW, and message transport. Offscreen Web Worker emits best-effort heartbeat messages, while a 30-second alarm provides recovery. The DOM is used only for the floating controls.

**Tech Stack:** Chrome MV3, JavaScript modules, Node test runner, headless Brave CDP.

**Spec:** docs/superpowers/specs/2026-12-07-leader-continue-5s-design.md

## Global Constraints
No API key/model selector, native host or OmniMCP bridge. Fixed 5000ms per completed final. No slider. Red capture indicator until a genuine captured request. Never resend uncertain submissions. Background timers may be delayed by browser suspension.

## Review Focus
- Unverified POST after worker restart must never be replayed; cross-tab duplicate must be blocked.
- Pending generation must not be misclassified as an empty final.
- Captured user message contents must never be persisted in extension storage.
- Worker fallback must not interrupt an active POST.
- Navigation, hidden tab, and simultaneous tab startup must remain isolated.

### Task 1: Five-second pure state machine
**Files:** extension/core.mjs, extension/protocol.mjs, tests/core.test.mjs.
- [x] Write failing tests for Start/capture/5-second due/nonempty/empty/multitab.
- [x] Implement pure reducer and strict chat URL parser.
- [x] Verify with node --test tests/core.test.mjs.

### Task 2: Background engine and capture
**Files:** extension/background.mjs, extension/pow.mjs, tests/worker.test.mjs.
- [x] Write failing tests for per-tab Start, Stop, independent captures, ownership.
- [x] Implement session storage, request observation and PoW.
- [x] Verify no overlapping same-chat sends, including unverified prior sends.

### Task 3: Original UserJS-style UI and best-effort clock
**Files:** extension/content.js, extension/clock.html, extension/clock.js, extension/ticker.js, extension/manifest.json, tests/ui.test.mjs.
- [x] Write failing UI/manifest tests.
- [x] Reuse original floating markup/styles but remove interval slider, fixed 5s, red capture.
- [x] Offscreen Web Worker heartbeat with 30-second fallback.
- [x] Verify with node --test tests/ui.test.mjs.

### Task 4: End-to-end contract tests
**Files:** tests/send.test.mjs, tests/brave_smoke.py.
- [x] Mock genuine request capture, one continue after final + five seconds, and empty-final STOP.
- [x] Test restart/uncertain-send and fallback alarm safety.
- [x] Run isolated Brave clean-profile test across three tabs (no authenticated ChatGPT POST).
- [ ] Real signed-in ChatGPT HTTPS/PoW/stream E2E verification (not established).

### Task 5: Package and deploy
**Files:** README.md, TEST_RESULTS.md, versioned extension ZIP.
- [ ] Verify all tests and package.
- [ ] Back up previous installed extension and deploy with no stale background scripts.
- [ ] Record real-world limitations and installation/Reload instructions.
