# Gateprint

Gateprint checks a proposed Solana swap **before an AI agent asks someone to sign it**. It checks the token, fetches an independent route and price, and returns **Allow**, **Warn**, or **Block** with a signed receipt that shows the evidence behind the decision.

[Open the app](https://mint-sentinel.vercel.app/) · [AI Agents track](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/) · Data by CoinGecko API

## Why it matters

A wallet approval is a poor place to discover that a swap quote was wrong or that the token can still be frozen. Someone reviewing an agent's proposal needs to know where the numbers came from and which risks were checked. Gateprint gives the agent and its operator a separate check they can read before signing and verify afterward. An Allow is a policy result, not a safety guarantee or authorization to trade.

## Try it

1. Open the app and choose **Run agent walkthrough**. Watch it compare a proposed SOL-to-JUP swap with independent market and route data. JUP is the default because it returned **allow** in live checks on 15 Dec 2026. Pick **USDC** to see **warn** (active mint and freeze authority), or switch the workbench to **strict** to see **block**.

   Verdicts are recomputed from live CoinGecko and Solana data on every call, so they can differ from the demo video. The video uses BONK and shows allow. On 15 Dec BONK returned **block** (`thin_pool`) for a while, because the largest pool reserve CoinGecko reported was under the $50k normal-policy floor, and **allow** again later that day. A block there is the gate failing closed on live data, not a bug.
2. Open a receipt. It shows the selected policy, the reasons for the decision, and where each number came from.
3. For an integration, point an MCP client at `https://mint-sentinel.vercel.app/mcp`. The read-only tools are `check_token`, `gate_swap`, and `get_receipt`.

[Demo walkthrough](docs/demo.md) · [Strict-policy receipt](docs/screenshots/gateprint-02-receipt.png) · [Agent walkthrough screenshot](docs/screenshots/gateprint-03-agent-walkthrough.png)

## Evidence

| Item | Result |
|---|---|
| Tests | `npm test`: 26/26 passing (quote verification, policies, receipt signatures, MCP, rate limit, Devnet gate) |
| Devnet | 7 finalized ALLOW-gated memo transactions (listed below); BLOCK/WARN receipts get HTTP 403 from `/v1/devnet/prepare` |
| External agent | [Run log](docs/agent-run-2026-12-14.md): two Allowed receipt references anchored on Devnet; one mismatched quote refused |
| Rate limit | Unit-tested (429 + `Retry-After` after the limit); `RateLimit-Limit/Remaining/Reset` headers checked on the live MCP |
| Screenshots | [Landing](docs/screenshots/gateprint-01-landing.png) · [Strict BLOCK receipt](docs/screenshots/gateprint-02-receipt.png) · [Agent walkthrough](docs/screenshots/gateprint-03-agent-walkthrough.png) |

## Devnet proof

The test flow anchored seven Allowed receipt references in finalized Solana Devnet memos. This demonstrates receipt verification and the memo gate. No proposed swap was executed and no mainnet funds moved.

1. [`2c3aCB…pp8Y`](https://solscan.io/tx/2c3aCBrCkcg2ZFrVpBWVmQbmokpzrgdvAoiJ18AePjrmPMaD7S3XmokYPH147wsjyj3Q9iomHhtPjuFexZgypp8Y?cluster=devnet)
2. [`2sZaQ9…Uj5F`](https://solscan.io/tx/2sZaQ9HDoVwGbUCMY1m7fke2qceaMVfx7VEZgB3QuqY1nXAVF73LmxepGnXAeZXBVdnGxPXphFS11qD7hX8rUj5F?cluster=devnet)
3. [`3kfKM9…QKMe`](https://solscan.io/tx/3kfKM97qKNysmvkeMmkoDqmap6SfvjUUAUKHMbvA33Am65Zy4HgCAtiUgnAKc8oCwQ4ByyrkwMi8XQDikLSPQKMe?cluster=devnet)
4. [`3uP7D6…bcdy`](https://solscan.io/tx/3uP7D6oR9mzxWpEmGUY5TVmq77XVwcV6TAbJorHAFC55jqNTBazEtredZNCVppSQbTN2qLiSmsPCa89khXm8bcdy?cluster=devnet)
5. [`5KkeRs…JLrD`](https://solscan.io/tx/5KkeRsVk2Nj2a68Ny4F5Y67HrNHbqyhx69XfBMSLyp4tcbE8RBmNEhMYZvd61bmHdGYGNqc3wPXRXbNSE8srJLrD?cluster=devnet)
6. [`5hRtm8…iHQs`](https://solscan.io/tx/5hRtm8rJhXQBAs1CV5FdDFGdkWmd1vaFRScsW5hpaD6MSavJnhxJHjddZeotFNjFtLN8iBeWtzSWSbMKUxjxiHQs?cluster=devnet)
7. [`sBub97…nLhc`](https://solscan.io/tx/sBub97yimfYFhdTMoSrmuotgGg3UM21NFEyMs3roFULi9jUTzeioJ7jFP8Qfm4EbZT4jWfKoQpMsEBWoaghnLhc?cluster=devnet)

## How CoinGecko data drives it

CoinGecko calls are server-side in [`src/research.mjs`](src/research.mjs) (`load()`), cached 30 s per mint; the decision logic is in [`src/service.mjs`](src/service.mjs).

| Endpoint | Used for | Code |
|---|---|---|
| `/onchain/networks/solana/tokens/{mint}/info` | Mint and freeze authority, decimals (cross-checked against Solana `getAccountInfo` in `src/solana-rpc.mjs`) | `src/research.mjs` |
| `/onchain/networks/solana/tokens/{mint}/top_holders?holders=10` | Top-10 holder share | `src/research.mjs` |
| `/onchain/networks/solana/tokens/{mint}/pools` | Largest pool reserve and pool age | `src/research.mjs` |
| `/onchain/simple/networks/solana/token_price/{mint}?include_last_trade_timestamp=true` | USD price for the independent swap valuation | `src/research.mjs` → `src/service.mjs` |
| `/onchain/networks/solana/tokens/{mint}/trades` | Last trade time, so stale prices fail closed | `src/research.mjs` |

The Jupiter route check (`lite-api.jup.ag/swap/v1/quote`) is in [`src/jupiter.mjs`](src/jupiter.mjs).

## How the check works

- **Token:** Gateprint checks liquidity, top-holder concentration, price freshness, and mint and freeze controls. It cross-checks mint fields with Solana RPC.
- **Swap:** The server values both sides with CoinGecko and asks Jupiter for its own read-only quote for the same pair and amount. It records missing or conflicting evidence in the decision.
- **Receipt:** The signed receipt records the policy, reasons and sources. `get_receipt` verifies it again without needing the original server instance.

The hosted MCP accepts JSON-RPC over HTTP POST. For local stdio use `npm run mcp`.

## Limitations

- An ALLOW means the evidence fell inside the selected policy. It is not a safety guarantee or permission to move funds.
- Rate limits (60 checks per minute per client by default, `RATE_LIMIT_PER_MIN`) and the evidence cache are per serverless instance, with no shared store. A client spread across several warm instances can exceed the nominal limit. The 429 message says so too.
- Example verdicts (JUP allow, USDC warn, BONK in the video) reflect live data on the day they were checked, not fixed outcomes.
- The Devnet proof anchors a receipt reference with SPL Memo; it does not execute the swap.
- Tokens CoinGecko cannot price, or with conflicting authority data, are blocked or marked unavailable rather than estimated.

## Run locally

Requires **Node.js 22+**. No npm packages.

```sh
git clone https://github.com/dcablorh/MintSentinel.git
cd MintSentinel
cp .env.example .env   # add your own CoinGecko key for live mode (server-side only); npm start reads .env
npm test
npm start         # Gateprint at http://127.0.0.1:4202 (live mode by default)
```

| Env (names only) | Default / notes |
|---|---|
| `GATE_MODE` | Local override. Defaults to `live`. Use `fixture` only for isolated testing. |
| `COINGECKO_API_KEY` | server-only Analyst/Pro key. **Never** in the client, README examples or commits |
| `COINGECKO_BASE_URL` | `https://pro-api.coingecko.com/api/v3` (allowlisted roots only) |
| `RECEIPT_SIGNING_SECRET` | 32+ chars. Falls back to a one-way derivation of the server key, else per-process random |
| `SOLANA_RPC_URL` | official mainnet RPC allowlist only |
| `PORT` | `4202` |

`npm run smoke:live` exercises the live adapter (fail-closed without a key; records observed decisions with one).

[Track specification](https://github.com/RicheySon/ideas/tree/main/tracks/02-ai-agents-firewall)
