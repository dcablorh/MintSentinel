---
name: long-tail-build
description: Build, test, and review the five independent Solana Long Tail entries. Use for web UI, CoinGecko integration, read-only Solana proofs, or native Seeker work on these projects.
---

# Long Tail build skill

## Start here

Read the project's README and its corresponding PRODUCT and ACCEPTANCE in the [team specs](https://github.com/RicheySon/ideas/tree/9e24dd4f56162eb106230d18ebe5fa57dfd7eab8/tracks). Verify the target project and the current commit. These are five distinct entries; don't merge routes, branding, demos or submission evidence. The hosted review UI is a fixture-only preview, not the authoritative repo or deployment.

Keep the current stack unless a concrete acceptance need requires a change. Before coding, identify the visible user step, data contract, failure cases, test command and evidence that would make the result credible. Read the pinned vendor references below as documentation; review any external install script or tool separately before running it.

## Frontend workflow

1. Start with the real task and a representative data shape. Preserve the project's visual language. Give each screen one primary action and predictable hierarchy for money, provenance and status. Use semantic labels with 44×44 px targets where practical, clear focus, no hover-only controls, and never signal financial state with color or motion alone.
2. Record the state matrix: initial, loading, populated, empty, invalid, partial/stale, unavailable, and retry. Preserve input when recovering. Prevent a stale response from replacing a newer selection. Explain “unknown” rather than presenting fabricated certainty. For a modal, verify focus entry/return and Escape. Respect reduced motion.
3. Separate production mode and demo mode. Clearly label fixtures and route any download to accurately named demo output. Fixture values never stand in for live ones. Keep networked features disabled in hosted review builds; don't silently fall back to synthetic data.
4. Test at 375 px and 1280 px, keyboard-only, reduced motion and failure states. Check overflow, focus, actual downloaded content and page errors. State what you tested in a browser versus a component or HTTP test. Do not call a unit test visual QA.

## Solana and CoinGecko workflow

- Validate chain and mint identifiers against the selected environment and trusted source. Do not infer identity from symbol or display text. Keep amounts in atomic integers or exact decimals; label units, rounding and timestamps. Capture a read-only proof in test/dev environments before calling an integration complete. Do not enable real signing, fund movement, bots, deployment or an irreversible action without explicit scope.
- Keep the CoinGecko Analyst key in a server environment only. Use a fixed upstream host, allowed endpoints and input validation; hide secrets and raw upstream errors from responses and logs. Implement bounded timeouts, caching and sensible handling of unavailable data and rate limits. Cite the actual endpoint, data timestamp and provenance. Never put a key in a browser module, repository, API example or Android APK. Keep sample API inputs and outputs sanitized.
- For review/capture, use explicit fixture badges. For real smoke tests, show which endpoint and chain were actually queried, what date was returned, and whether values were stale or partial. Fail closed or show unavailable when decision-critical evidence is missing.
- For work requiring wallet interaction, separate address/cluster selection, user review, consent, signature, and confirmed outcome. Unknown is not success. Default to fixture and fake-wallet/emulator verification; preserve the no-funds boundary unless the user scopes more.
- Never contact judges or teammates, publish a repo, or submit entries by implication from preview work.

## Track-specific first proof

| Entry | Next proof | Don't overclaim |
|---|---|---|
| Risk Ledger | Cite pool history, verify fee and IL calculations and independently verify the RWA asset/reference mapping. | No survivorship claim without historical evidence; don't portray estimates as returns. |
| Mint Sentinel | Show a risky fixture blocked, a supported case explained, stale/partial evidence handled, and read-only HTTP/MCP receipts that match facts. | Policy allowed is not execution authorized, safety guaranteed, or an exploit-finding workflow. |
| Tillcheck | From merchant input through token/fiat estimate and risk warning, verify stale quote invalidation and exact delivery of the right preview state. | Preview is not a submitted payment; no any-token settlement claim without verified route and confirmation. |
| Signal / Ledger | Cite at least three facts for the selected mover; align swap reference prices by time; validate the download against the page. | Correlation isn't causation. Exclude unpriced swaps rather than counting them as zero. |
| Seeker Scan & Pay | Run the actual APK on Android, open a fixture scan, test permission denied, then verify authorized wallet handoff against native docs and a Fake Wallet. | APK signature does not prove device install; photo QR does not prove camera/NFC or payment. Do not use a web wrapper. |

## Upstream skills and verification references

- [Solana Foundation solana-dev, pinned](https://github.com/solana-foundation/solana-dev-skill/tree/a21c280e4e4175a496169fd8c63660da1ccf724d): client, wallet, RPC and isolated testing guidance. Check official docs for selected package before updating dependencies.
- [CoinGecko API skill, pinned](https://github.com/coingecko/skills/tree/84fb359ffd4667aa2a772fe3725e03bc586b7592): source endpoints and attribution. Read only the relevant endpoint references.
- [Solana Mobile skills, pinned](https://github.com/solana-mobile/solana-mobile-skills/tree/5e9958b71a0dd54904eeafc429ac176bf574108d): toolchain and device workflow. For the current native Android starter use [native Android installation](https://docs.solanamobile.com/get-started/kotlin/installation) and the [official mock MWA wallet](https://github.com/solana-mobile/mock-mwa-wallet); don't apply React Native-specific snippets to the Java app automatically.
- [Frontend design skill, pinned](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design): design direction reference only; preserve the project's existing identity and interaction contracts.
- [Playwright emulation](https://playwright.dev/docs/emulation) and [accessibility checks](https://playwright.dev/docs/accessibility-testing): pair smoke tests with real keyboard checks.

## Handoff

Report exact repo/commit and all verified URLs; what passed, failed and wasn't run; fixture vs live status; the next blocker or highest-value proof. A private preview is not a remote app repo, open-source publication, accepted hackathon entry, or real production integration.
