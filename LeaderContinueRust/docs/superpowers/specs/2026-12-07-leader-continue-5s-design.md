# Leader Auto Continue 5s — Approved Design (2026-12-07)

**Purpose:** Replace the prior slider/capture/test popup flow with the original UserJS v2.6 floating control style and a fixed five-second background scheduler.

**User flow:** On each existing ChatGPT conversation tab, click the floating ↻ button, then ON. ON starts automatic request capture: the timer is red until the extension observes a genuine ChatGPT message request in that same tab containing the required profile. After successful capture, the timer returns to its normal color. No Capture/Test buttons, no slider, no separate API key or model selector.

**Continuation:** The extension reads only the selected chat. A completed assistant response with nonempty *plain text* begins a five-second delay, after which one `continue` message may be sent. If the completed final response has zero text, STOP. Generation still in progress is not considered empty. Unverifiable output, secondary verification, uncertain delivery, or a crash must fail closed without an automatic duplicate.

**Tab isolation:** Every tab has independent ON/OFF/capture/timer state. The same conversation cannot be active in two tabs, including when a previous send is unverified.

**Chosen design:** MV3 service worker for state/HTTPS/PoW; offscreen document hosting a Web Worker for a best-effort ~1s heartbeat; persistent state with an uncertain-delivery recovery barrier. Browser alarms alone cannot provide a dependable five-second cadence (documented 30s minimum in Chrome 120+); content-script timers also throttle in inactive tabs. No OmniMCP bridge or native host.

**Constraints:** Genuine request body/profile is not retroactively recoverable. At first Start, the extension listens for the next ordinary message the user sends in that chat. Browser suspension can delay the five-second clock. Authenticated ChatGPT private HTTPS/PoW compatibility needs an authorized live test; mock success is not live success.

## v4.1.0 workflow change
ON automatically sends the initial continue through the real ChatGPT thread composer after durably persisting a UI-send intent. The extension captures the genuine request and matches the resulting assistant final to that user message ID, not an older reply. Later continues use background HTTPS/PoW. Missing capture within 25s triggers REVIEW, never automatic replay. Synthetic browser UI tests do not prove real authenticated ChatGPT POST success.
