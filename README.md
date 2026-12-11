# Mint Sentinel

A read-only preflight gate for the Long Tail **AI Agents** track. Ask an agent to show its evidence before a proposed Solana swap. The tool checks each mint, compares an optional caller-supplied output against indicative prices, and returns an auditable **allow**, **warn**, or **block**. An allow means the supplied evidence fell inside the selected policy; it is not authorization or a safety guarantee.

## Run offline

Requires Node.js 22+. No packages or API keys are needed for the synthetic demo.

```sh
npm test
npm run demo     # exercises the actual stdio MCP process: block, then allow
npm start        # local console at http://127.0.0.1:4202
```

In the workbench choose **Risky mint**, **Swap quote**, or **Missing evidence**, then **Run check**. Open any figure's source, copy the JSON, or download the same receipt as Markdown or JSON. Fixture mints are artificial placeholder addresses, not real token research. The console asks for the token's smallest units, not decimal display amounts. The busy indicator appears only while a real request is pending; reduced motion keeps the indicator static and removes receipt animation.

Build a matching private fixture-only browser preview with `node scripts/build-private-preview.mjs /path/to/mint-sentinel`. Serve that folder with static HTTP at `/mint-sentinel/index.html`. The preview makes no service calls and pins its policy source revision; it does not verify live market data.

See [demo outline](docs/demo.md) for a walk-through and exact requests.

## Agent integration

Use a standard stdio MCP client with an absolute path to `src/mcp.mjs`. The server implements initialization, listing, and calls for these tools:

- `check_token`: `{ "mint": "<Solana mint>", "policy": "strict" }`
- `gate_swap`: `{ "mintIn": "<mint A>", "mintOut": "<mint B>", "amount": "<raw input units>", "quote": { "outAmount": "<raw output units>" }, "policy": "strict" }`
- `get_receipt`: `{ "id": "<receipt ID returned by a prior call>" }`

Both gate tools are also available as JSON POST requests at `/v1/check_token` and `/v1/gate_swap`; receipts are available from the same process at `GET /v1/receipts/{id}` and `?format=md`. Receipts are process-local and bounded to 128 entries. HTTP and MCP processes do not share a receipt store. This version has no tools to sign, create or send transactions. Treat fixture results, blocked or missing evidence, and warnings as review-only. Do not use this prototype as an autonomous execution control.

## CoinGecko and Solana

The optional live adapter accepts the Pro Analyst key only on the server. To try it, use `.env.example` as a template for a private ignored `.env`, set `GATE_MODE=live`, supply `COINGECKO_API_KEY` securely (never in the client), optionally set `COINGECKO_BASE_URL` to the allowlisted Pro root, then start with `node --env-file=.env src/http.mjs` or `node --env-file=.env src/mcp.mjs`. Live mode is fail-closed, never silently substitutes fixture data, and uses a fixed CoinGecko host allowlist. Failed lookups, denied endpoints, invalid fields, and stale holder snapshots never become an allow.

Without `COINGECKO_API_KEY`, live checks **block** with a clear credentials message. Market-based **allow** / **warn** need an Analyst/Pro key. Reproduce evidence with:

```sh
npm run smoke:live                 # no key → fail-closed block only
# after binding COINGECKO_API_KEY:
GATE_MODE=live node --env-file=.env scripts/smoke-live.mjs
```

`GET /v1/config` in live mode returns the verified mint allowlist (BONK / WSOL / USDC / USDT) and whether a key is configured — never the key value. Mocked upstream responses cover the adapter in CI; credentialed live allow/warn/block still need a bound key.

- [Token Info](https://docs.coingecko.com/reference/token-info-contract-address): Solana mint/freeze authority indicators, name and token decimals.
- [Top Token Holders](https://docs.coingecko.com/reference/top-token-holders-token-address): largest holders' shares of supply and snapshot time; raw ten-wallet concentration, not entity attribution or the top tenth of all wallets.
- [Top Pools](https://docs.coingecko.com/reference/top-pools-contract-address): reserve and age of the largest returned pool that matches the requested mint. A pool reserve is not executable order-book depth or transaction-specific liquidity.
- [Onchain token price](https://docs.coingecko.com/reference/onchain-simple-price): token reference price. Both mints' prices and decimals are used to compare a supplied amount pair in USD. This does not verify a Jupiter quote, routing, fees, or market execution. A live swap estimate therefore produces at least a warning until a trusted quote source is added.

Each research figure includes provider, endpoint and retrieval time. The gate also uses source timestamps: top-holder data can be at most 24 hours old, and the latest observed trade can be at most 10 minutes old. Missing, malformed, or more than one minute future-dated timestamps block the check. The last-trade age is a conservative freshness check, not a claim about when GeckoTerminal computed the indicative price. A shorter-than-ten holder list is accepted only if fresh Token Info reports the same total holder count and the two holder snapshots are within one hour; an incomplete sample is never treated as the top ten. Live attribution: **Data by CoinGecko API**. Solana-specific inputs are decoded as 32-byte base58 keys, and market requests use the Solana network. No chain write, wallet access, signer, or simulation is needed.

Mint authority, freeze authority, and decimals are independently read with Solana [`getAccountInfo`](https://solana.com/developers/docs/rpc/http/getaccountinfo), using `jsonParsed` and `finalized` commitment. The response must be an initialized SPL Token or Token-2022 mint. Each field is compared against CoinGecko Token Info. Missing or conflicting readings block both policies; a missing authority field is not interpreted as an explicitly null authority. JSON/Markdown and the console distinguish the Solana retrieval time and RPC context slot from the CoinGecko retrieval time. The context slot is not the mint's last-modified slot or a block timestamp. This reads authority presence, not token extensions, issuer behavior, a wallet's balance or transaction details.

`npm run smoke:solana` performs one keyless, read-only lookup of the publicly documented [Circle USDC mint](https://solana.com/developers/docs/payments/how-payments-work). It does **not** return a gate decision. The only accepted `SOLANA_RPC_URL` values are `https://api.mainnet.solana.com` (default) and `https://api.mainnet-beta.solana.com` (legacy official alias), optionally with a trailing slash. Public RPC is best effort; this starter never submits transactions, follows redirects to alternate hosts, or treats an RPC outage as evidence of safety.

| Rule | Normal | Strict |
|---|---:|---:|
| Active mint or freeze authority | Warn | Block |
| Largest observed reserve below | $50,000 · warn | $250,000 · block |
| Top-ten wallet share above | 65% · warn | 45% · block |
| Pool age below | 24 hours · warn | 72 hours · block |
| Quote deviation above | 1.5% · warn | 0.8% · block |
| Missing evidence, stale holder/price evidence, or absent quote for swap | Block | Block |

Supported threshold overrides are validated through both APIs. This is a localhost starter, not a hosted/multi-tenant product; it needs explicit ownership approval and deployment hardening before being exposed publicly. No live signing demo, public video, deployment, or submission has been attempted. The scoped next verification is a credentialed read-only smoke test against the actual four endpoints and a real client setup.

[Original track contract](https://github.com/RicheySon/ideas/tree/main/tracks/02-ai-agents-firewall) · [Track listing](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/)
