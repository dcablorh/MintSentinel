# Demo outline (approximately 90 seconds)

1. Run `npm run demo`. Introduce Mint Sentinel as an evidence gate in front of a proposed swap, not the executor.
2. The first MCP call checks the synthetic risky mint in strict mode and blocks. Mint/freeze authority, thin reserves, concentration, and pool age appear as independent findings.
3. The next MCP call compares a synthetic 100 reference-token input and a 9.97 liquid-token quote. Its indicative difference is 0.30%; it returns allow under the strict thresholds, with execution still disabled.
4. Open the console, choose **Risky mint**, run the check, and expand a metric. Download the Markdown and JSON proofs. Re-run using **Swap quote** for the separate two-mint comparison.
5. Explain the provenance boundary: fixture receipts are labeled synthetic. The server includes an opt-in CoinGecko adapter for four real Solana market-data calls. Without `COINGECKO_API_KEY`, live mode only proves fail-closed **block**. Credentialed live allow/warn/block needs the Analyst key bound as a server/environment secret.

Repeat an HTTP call:

```sh
curl -sS http://127.0.0.1:4202/v1/check_token \
  -H 'Content-Type: application/json' \
  -d '{"mint":"11111111111111111111111111111113","policy":"strict"}'
```

Live smoke (fail-closed without a key; full allowlist when keyed):

```sh
npm run smoke:live
```

After a key is available, expected allowlist roles (observed, not invented): USDC strict → block (authorities); USDC normal → warn; BONK normal → allow when holders/pools/price are complete and fresh.

The MVP intentionally leaves the real-signature acceptance item, deployment and the submission video outside this first slice.
