# Morning inbox component browser checks

This development harness imports the actual `MorningNotificationsV2` and `MorningReportsV2` components and their browser decoders. Synthetic inputs exist only under this scripts directory; the production application has no import or route for this harness. It does not call hosted functions, providers, persistence or delivery transports.

After installing the repository dependencies and isolated Playwright tooling with its Chromium browser, run:

```sh
NODE_PATH=/path/to/playwright/node_modules node scripts/autospy-inbox-browser.mjs /absolute/evidence/output
```

`AUTOSPY_INBOX_BROWSER_EXECUTABLE` may point to an existing Chromium executable. When omitted, Playwright uses its installed browser. The runner starts and closes its own loopback Vite server, compiles the real application CSS into a temporary directory, and blocks requests to other origins. It needs no environment secrets or live service configuration. The temporary stylesheet is removed after the run.

The matrix checks desktop, 390-pixel mobile and 320-pixel mobile layouts; light and dark themes; touch target size and CTA contrast; exact displayed notification counts; explicit acknowledgement followed by authoritative refresh; serial renewal and acknowledgement; malformed/denied responses; hung read and acknowledgement expiry; unknown mutation outcomes; offline and hidden lifecycle clearing; and valid, invalid and denied direct report selection. The hidden case explicitly simulates the Document visibility signal in Chromium; it leaves production component logic unchanged. The isolated link destination passes synthetic data to the actual report component, while separate page tests verify real endpoint and URL query wiring.

The output contains screenshots and `results.json` with each check, browser version, source hashes before and after, generated stylesheet hash, commit, any failure and blocked requests. Every source hash must remain unchanged. These checks establish component behavior and layout, not production activation, a provider-data certification or a design-fidelity score.
