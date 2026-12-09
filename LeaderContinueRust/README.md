# Leader Auto Continue 5s — v4.6.5-rc1 (OmniMCP Project Agent)

## v4.6.5-rc1 — Dots recognition (fail-closed)

- Recognizes a Dot's distinct direct-room URL `https://chatgpt.com/dots/<account>~<dot>`, without treating that ID as a UUID ChatGPT conversation or passing it to native OmniMCP.
- Registers an encountered Dot room in the existing chat list with OFF (not falsely ON), supports opening/removing its list entry, and rejects automatic Dot start. The ordinary ChatGPT and Project paths are unchanged.
- The official `/dots` landing page, `/dots/home`, and ambiguous/unknown routes are never treated as a chat.
- **Not full Dots auto-continue**: We have no verified Dot reply-completion/empty-final transport. Sending `continue` automatically on the Dot page is disabled until a separate verifier and authenticated live acceptance exist. No UI style/layout changed and no user tab was clicked.
- 77/77 JavaScript and 15/15 Python tests passed in isolated source, plus syntax checks. This is not an authenticated LIVE PASS.


## v4.6.4-rc1
Restart intent now carries the exact previously observed native run ID and terminal phase from the user action. Background cannot synthesize authorization for a delayed START from its newer read. Popup and floating list preserve the observed identity; native host rechecks it. Missing or stale fences fail closed. No visible UI layout or styling changes.

71 JavaScript and 15 Python tests passed in isolated staging. Authenticated live acceptance and deployment remain pending; an existing native sending session was observed, so this candidate is not installed over that session.

## v4.6.3-rc1 — explicit native restart fence

A stopped or paused native run cannot be revived by a delayed START merely carrying a new UUID. Restart now requires the exact previous native run identity obtained from an authoritative status check, and a real ON click or authorized extension popup intent. Untrusted programmatic page clicks cannot initiate START. The floating and toolbar chat lists refresh native active statuses before showing cached ON. The visible UI layout and styles are unchanged.

Tests: 70/70 JavaScript, 15/15 Python, JS/Python syntax and manifest JSON checks PASS. These do not establish authenticated live extension acceptance; installed Brave still needs a verified reload after source deployment. No existing user chat was sent a test message.

This release adds a **Project-only native agent mode**. In the ChatGPT Project configured in the owner's local OmniMCP installation, the floating ON control starts a durable, browser-tab-independent native process. The browser extension only sends conversation ID and ON/OFF/status commands. Provider account cookies, authorization tokens, device profiles, challenge material, and chat text **never cross into the native-messaging protocol**. The native process uses the existing locally configured OmniMCP HTTP transport; it does not copy or modify OmniMCP's authentication implementation.

After a verified completed text final, the agent waits five seconds, records a durable send intent, submits one literal `continue`, and verifies the final for the exact submitted user ID. A completed stream with no final text stops after settlement. Uncertain sends are never automatically replayed. After an interrupted attempted send, recovery first performs a **read-only exact-user reconciliation**; without proof it holds CHECK. An authenticated Project/account binding change refuses work.

**Scope:** The agent works only with normal conversations in the currently configured OmniMCP Project; arbitrary personal `/c/...` and other Projects retain the existing v4.5 browser-capture/UI fallback. Browser-dependent verification is not silently bypassed.

**Installation on the owner's Arch/Brave machine:** The installed unpacked extension is `/mnt/work/PROJECTS/Browser.JS/LeaderContinueRust/extension`. A separate native messaging host in `../native/` must be registered to the exact extension ID, using `native/install_host.py --extension-id <id> --omnimcp-python <installed-omnimcp-venv-python>`. The installer writes one owner-only Brave NativeMessagingHosts allowlist manifest. Reload the unpacked extension at `brave://extensions` and refresh ChatGPT. Brave must stay running; the underlying OmniMCP authentication setup must remain valid. In the popup, Project chats show ON/OFF/X like other conversations.

**Test distinctions:** Node tests, Python state tests, and isolated Brave UI tests are engineering regressions; they are **not live PASS**. A dedicated real ChatGPT Agents Project QA conversation independently demonstrated two native-transport `continue` messages and a terminal no-text reply, with no user tab performing the sends. The fully reloaded **extension → Native Messaging → OmniMCP → live ChatGPT** path needs its own end-to-end result before calling the browser extension LIVE PASS.

Older v4.5.0-rc1 ZIP remains available for rollback.

## v4.6.1 live integration

User-reloaded Brave showed v4.6.1 and native `omnimcp` mode. A real QA chat submitted `continue` over the native bridge, then auto-stopped on an empty final after its tab closed. A second dedicated QA chat demonstrated QA_READY → continue → QA_FIRST → continue → blank final while the tab was closed. Native SQLite recorded 2 sends and STOP; the ChatGPT transcript showed exactly two continues at the first inspection.

Subsequently, a new run was observed on that second stopped QA chat after reopening, with its origin undetermined. Reopening another STOPped QA chat did not reproduce an automatic restart. This prevents an unconditional PASS for unexpected-run prevention. Both QA chats were stopped; no further extension Reload was performed.

Native host fixes app-root permissions to 0700 after validating ownership, including when the root already exists at mode 0755. Only the configured OmniMCP Project supports native mode; other chats still use browser mode.

## v4.6.2-rc1 — STOP/reopen race hardening

Native status now reconciles synchronously from the owner-local host when a Project conversation is opened: stale browser ON is never trusted over host STOP. Every real ON has a fresh UUID start ID. Native SQLite persists that ID across STOP and refuses to reactivate a finished run when an old start is replayed. A different explicit ON gets a new ID. Account/Project binding is validated before idempotent reuse. These fix the demonstrated state-consistency and replay vulnerabilities.

This version needs Brave unpacked extension Reload to become active. Source and native host files are installed, but **do not call v4.6.2 live PASS before checking that Brave actually shows v4.6.2 and the real STOP → reopen behavior works**. No reload has been proven at the time of this note.
