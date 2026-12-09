# Leader Auto Continue — cumulative verification

## v4.6.5-rc1 (Dots)
- 77/77 JavaScript tests PASS; 15/15 Python native tests PASS.
- Added Dots direct-room route syntax tests, invalid/landing-route rejection, and mocked background tests for Dot registration, status, popup list, and fail-closed START.
- No native or ChatGPT conversation REST call is made for a Dot route. Automatic Dot send remains disabled pending verified reply-completion semantics and live verification.
- v4.6.4 native restart intent is included in this staged release.
- No authenticated live tests, no user tab clicks and no claimed live success; this is source-level evidence only.


## v4.6.4-rc1
- JS 71/71 PASS; Python 15/15 PASS.
- Delayed START without a prior terminal fence and mismatched terminal phase are refused; correct observed fence is accepted in synthetic tests.
- Scope: isolated source regression tests only. No production browser interaction, no live provider calls, no deployment over active native session.


## v4.6.3-rc1 (2026-12-07)

- 70/70 JavaScript unit tests PASS, 15/15 Python state/native tests PASS.
- Syntax/JSON checks PASS.
- Regression: synthetic page click cannot create an ON request; explicit restart fence blocks delayed or mismatched native START after STOP/PAUSED; native popup list refreshes STOP instead of cached ON.
- Isolated-browser smoke scripts updated for trusted mouse input but NOT executed here. Authenticated live acceptance is still PENDING; existing Brave windows were not clicked, reloaded or used for test messages.
- Source deployment and ZIP publication are not proof that loaded Brave has adopted the release.

---

## v4.6.1-rc1 Verification

- Python native scheduler tests: 11 passed, 0 failed.
- JavaScript tests: 65 passed, 0 failed, including Project route, native host command validation, same-tab legacy collision, scope state, and existing capture regression checks.
- Syntax: JavaScript `node --check`, Python compileall, manifest JSON: PASS.
- Direct native-host handshake using the exact installed OmniMCP Python: returned configured Project ID and mode `omnimcp-project` without provider traffic.
- Dedicated real ChatGPT Project conversation `6b167958-c904-83e8-94ff-9434ae2b0df5`: user QA prompt -> `QA_READY`; first native direct `continue` -> `QA_FIRST`; after one explicit review/reset, second native `continue` -> no visible final text; native scheduler STOP; read-only ChatGPT UI confirmed two `continue` user messages. Transport was real, not mocked.
- Read-only crash reconciliation adopted a confirmed exact user final; no repeat of its earlier POST.
- First live script was intentionally interrupted after submitting, producing a fail-closed review state. The user-owned QA chat was inspected before resetting; no blind retry.
- The Brave-extension native-connector end-to-end run is a separate acceptance gate and must be reported independently.
- Constraints: Project-only, auth setup required, Brave must stay running. No provider verification bypass or automatic retry of an uncertain POST was added.

## v4.6.1 live findings

- Real Brave UI: v4.6.1 → ON → native `omnimcp`, with exactly 2 background continues and QA_FIRST followed by blank final in a dedicated Project chat; native database STOP while tab was closed.
- Host originally failed on preexisting 0755 app directory. Fix: owner validation plus fchmod to 0700.
- After reopening the second stopped conversation, another new run was observed. Origin not confirmed. Independent stopped-chat reopen remained OFF. Unexpected restart prevention is not yet a final live PASS.
- Engineering regressions: 66 JS and 12 Python tests, not substitutes for live verification.
- No extension Reload performed during these final checks.

## v4.6.2-rc1 QA (2026-12-07)

- RED regression reproduced: stale stored ON was returned after native host STOP; native start had no durable idempotency key.
- GREEN: 68/68 JavaScript and 14/14 Python tests pass in isolated source, plus JS/Python syntax checks.
- Source deployed to both LeaderContinueRust and LeaderContinue5s extension/native folders; v4.6.1 rollback copies retained in private isolated build directory.
- Authenticated end-to-end v4.6.2 live acceptance: **PENDING**, not PASS, because installed Brave runtime still reported v4.6.1 before a new verified Reload.
