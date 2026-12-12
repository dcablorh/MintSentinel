# ≤3 min demo script (live)

The existing MintSentinel release is at https://mint-sentinel.vercel.app. Verify its actual source mode before recording any live figures. The Gateprint review candidate was checked locally with explicitly labeled synthetic data, not live CoinGecko, Jupiter, or Solana RPC.

## Storyboard

| Time | On camera |
|---|---|
| 0:00–0:20 | Agents sign swaps on long-tail mints with no gate. Gateprint sits **before** the signature, as a hosted MCP server any agent can call. |
| 0:20–1:10 | Click **Run agent walkthrough**: intent → `initialize`/`tools/list` → `check_token` BONK → `gate_swap` (server fetches a Jupiter route and values it with CoinGecko) → tampered quote **BLOCK** → receipt → execution gate. |
| 1:10–1:45 | Receipt panel: independent CoinGecko valuation vs the route, per-field sources (expand **Show source**), **Data by CoinGecko API**. Open the signed permalink: stateless HMAC receipt. |
| 1:45–2:15 | Workbench: USDC under **strict** → BLOCK (active mint + freeze authority); execution gate stays locked. Switch to **normal** → WARN: same evidence, different policy. |
| 2:15–2:45 | On an ALLOW receipt, **Connect Solana wallet & sign Devnet proof** (wallet on Devnet, funded from faucet.solana.com) → Explorer link to the memo. |
| 2:45–3:00 | Terminal: `curl https://mint-sentinel.vercel.app/mcp` `tools/list`. Close: grounded, signed, fail-closed decisions for any agent. |

## Exact requests

```sh
curl -s https://mint-sentinel.vercel.app/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

curl -s https://mint-sentinel.vercel.app/v1/gate_swap -H 'content-type: application/json' \
  -d '{"mintIn":"So11111111111111111111111111111111111111112","mintOut":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","amount":"50000000","policy":"normal"}'
```

Local (no key): `npm start` runs the same UI and agent demo on labeled synthetic fixtures; `npm run demo` runs the stdio MCP.
