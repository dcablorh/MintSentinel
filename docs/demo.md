# ≤3 min demo script (live)

## 60-second judging cut

| Time | What to say and show |
|---|---|
| 0–10 seconds | An agent can propose a plausible Solana swap without proving that its quote is sound. |
| 10–40 seconds | Run the live walkthrough with an output token. Point to the separately fetched route and the result for the deliberately worsened quote. |
| 40–60 seconds | Open the signed receipt and show the decision, policy, and source timestamps. Show the wallet gate status without triggering a signature. |

**If the live demo is down:** Use the captured live receipt and walk through the evidence. The repository tests the same quote comparison and receipt verification behavior.

Live deployment: https://mint-sentinel.vercel.app. Verdicts are recomputed from live CoinGecko, Jupiter and Solana data on every call, so read the source mode shown in the app before quoting figures.

## Storyboard

| Time | On camera |
|---|---|
| 0:00–0:20 | Agents sign swaps on long-tail mints with no gate. Gateprint sits **before** the signature, as a hosted MCP server any agent can call. |
| 0:20–1:10 | Click **Run agent walkthrough** (JUP is the default token and the one used in the v2 demo video; see the live-data note below): intent → `initialize`/`tools/list` → `check_token` → `gate_swap` (server fetches a Jupiter route and values it with CoinGecko) → tampered quote **BLOCK** → receipt → execution gate. |
| 1:10–1:45 | Receipt panel: independent CoinGecko valuation vs the route, per-field sources (expand **Show source**), **Data by CoinGecko API**. Open the signed permalink: stateless HMAC receipt. |
| 1:45–2:15 | Workbench: USDC under **strict** → BLOCK (active mint + freeze authority); execution gate stays locked. Switch to **normal** → WARN: same evidence, different policy. |
| 2:15–2:45 | On an ALLOW receipt for a SOL-to-JUP swap, **Execute the gated swap on Devnet** (wallet set to Devnet, funded from faucet.solana.com) → Explorer link to the swap, with the receipt id in its memo. |
| 2:45–3:00 | Terminal: `curl https://mint-sentinel.vercel.app/mcp` `tools/list`. Close: grounded, signed, fail-closed decisions for any agent. |

## Exact requests

```sh
curl -s https://mint-sentinel.vercel.app/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

curl -s https://mint-sentinel.vercel.app/v1/gate_swap -H 'content-type: application/json' \
  -d '{"mintIn":"So11111111111111111111111111111111111111112","mintOut":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","amount":"50000000","policy":"normal"}'
```

Local (no key): `npm start` runs the same UI and agent demo on labeled synthetic fixtures; `npm run demo` runs the stdio MCP.

> **Live data note (15 Dec 2026):** verdicts are recomputed from live CoinGecko and Solana data. An earlier recording used BONK, which returned allow at the time. On 15 Dec BONK returned block (`thin_pool`) for a while because its largest reported pool reserve fell under the normal-policy floor, then allow again later the same day. The walkthrough now defaults to JUP, which returned allow in live checks that day. USDC stays a reliable warn (normal) and block (strict) example because those verdicts come from its active authorities.
