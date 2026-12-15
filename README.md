<div align="center">

# Gateprint

**A policy gate for Solana AI agents: check the swap before anyone signs it.**

[![live demo: mint-sentinel.vercel.app](https://img.shields.io/badge/live%20demo-mint--sentinel.vercel.app-2ea44f?style=flat-square)](https://mint-sentinel.vercel.app/)
[![demo video: YouTube](https://img.shields.io/badge/demo%20video-YouTube-d73a49?style=flat-square)](https://youtu.be/I9qVms7xIc0)
[![track: AI Agents](https://img.shields.io/badge/track-AI%20Agents-5a4fcf?style=flat-square)](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/)
[![tests: 34 passing](https://img.shields.io/badge/tests-34%20passing-brightgreen?style=flat-square)](#evidence)
[![network: Solana Devnet](https://img.shields.io/badge/network-Solana%20Devnet-9945ff?style=flat-square)](#devnet-proof)
[![data by: CoinGecko API](https://img.shields.io/badge/data%20by-CoinGecko%20API-8cc351?style=flat-square)](https://www.coingecko.com/en/api)

<a href="https://youtu.be/I9qVms7xIc0"><img src="https://img.youtube.com/vi/I9qVms7xIc0/hqdefault.jpg" alt="Watch the Gateprint demo video" width="480"></a>

[**Live demo**](https://mint-sentinel.vercel.app/) · [**Watch the demo video**](https://youtu.be/I9qVms7xIc0) · [**AI Agents track**](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/)

</div>

Gateprint checks a proposed Solana swap **before an AI agent asks someone to sign it**. It checks the token, fetches an independent route and price, and returns **Allow**, **Warn** or **Block** with an HMAC-signed receipt that shows the evidence behind the decision. An Allow receipt is what unlocks a real swap on Solana Devnet.

Gateprint is the product name. The repository and the Vercel project keep the original `MintSentinel` slug.

Submitted to the Superteam Earn **Long Tail** hackathon (Superteam x CoinGecko). Data by CoinGecko API.

## Why it matters

A wallet approval is a poor place to discover that a swap quote was wrong or that the token can still be frozen. Someone reviewing an agent's proposal needs to know where the numbers came from and which risks were checked. Gateprint gives the agent and its operator a separate check they can read before signing and verify afterward. An Allow is a policy result, not a safety guarantee or authorization to trade.

## What judges can verify

| Criterion | What Gateprint does | Where to look |
|---|---|---|
| **Usefulness** | Gives an agent and its operator a separate check they can read before signing and verify afterwards. A tampered quote is blocked under every policy, and missing, stale or conflicting evidence fails closed. Works over MCP, REST and a web workbench. | [Try it](#try-it) · hosted MCP at `/mcp` |
| **CoinGecko API** | Five CoinGecko endpoints (token info, top holders, pools, USD price, last trades) drive the verdict. Both sides of a swap are valued from CoinGecko prices, which are dated by their last trade so stale prices fail closed. | [How CoinGecko data drives it](#how-coingecko-data-drives-it) |
| **Solana integration** | Mint and freeze authority are cross-checked with `getAccountInfo`. An ALLOW receipt unlocks one real Devnet swap: wrap SOL, swap, unwrap and a memo naming the receipt, all in one transaction. BLOCK and WARN receipts get HTTP 403. | [Devnet proof](#devnet-proof) |
| **Technical depth** | Stateless HMAC receipts that `get_receipt` re-verifies; the server rebuilds the swap transaction byte for byte before broadcasting; receipts expire after 10 minutes; a shared Upstash rate limiter; an external agent script that executes only on ALLOW; 34 passing tests. | [Evidence](#evidence) · [How the check works](#how-the-check-works) |

## Architecture

```mermaid
flowchart LR
  Agent["AI agent or MCP client"] -->|"check_token, gate_swap"| Gate["Gateprint server"]
  Gate -->|"token info, holders, pools, price, trades"| CG["CoinGecko API"]
  Gate -->|"getAccountInfo: mint and freeze authority"| RPC["Solana RPC"]
  Gate -->|"read-only quote"| Jup["Jupiter route check"]
  Gate -->|"signed Allow, Warn or Block receipt"| Agent
  Agent -->|"Allow receipt only"| Exec["Devnet swap endpoint"]
  Exec -->|"wrap SOL, swap, unwrap, memo"| Pool["Gateprint pool on SPL Token-Swap, Solana Devnet"]
```

### How the check works

- **Token:** Gateprint checks liquidity, top-holder concentration, price freshness, and mint and freeze controls. It cross-checks mint fields with Solana RPC.
- **Swap:** The server values both sides with CoinGecko and asks Jupiter for its own read-only quote for the same pair and amount. It records missing or conflicting evidence in the decision.
- **Receipt:** The signed receipt records the policy, reasons and sources. `get_receipt` verifies it again without needing the original server instance.

The hosted MCP accepts JSON-RPC over HTTP POST. For local stdio use `npm run mcp`.

## Screenshots

Captured from the live deployment with live CoinGecko, Jupiter and Solana RPC data.

| | |
|---|---|
| <img src="docs/screenshots/gateprint-01-landing.png" width="420" alt="Landing page and workbench"> | <img src="docs/screenshots/gateprint-02-receipt.png" width="420" alt="Strict-policy BLOCK receipt with its evidence"> |
| <sub>Landing page and workbench</sub> | <sub>Strict-policy BLOCK receipt with its evidence</sub> |
| <img src="docs/screenshots/gateprint-03-agent-walkthrough.png" width="420" alt="Agent walkthrough: independent market and route data"> | <img src="docs/screenshots/gateprint-04-devnet-swap.png" width="420" alt="Gated Devnet swap result"> |
| <sub>Agent walkthrough: independent market and route data</sub> | <sub>Gated Devnet swap result</sub> |

## Try it

1. Open the app and choose **Run agent walkthrough**. Watch it compare a proposed SOL-to-JUP swap with independent market and route data. JUP is the default because it returned **allow** in live checks on 15 Dec 2026. Pick **USDC** to see **warn** (active mint and freeze authority), or switch the workbench to **strict** to see **block**.

   Verdicts are recomputed from live CoinGecko and Solana data on every call, so they can differ from the demo video. The v2 demo video uses JUP: allow under the normal policy and block under strict. As an example of live drift, on 15 Dec BONK returned **block** (`thin_pool`) for a while, because the largest pool reserve CoinGecko reported was under the $50k normal-policy floor, and **allow** again later that day. A block there is the gate failing closed on live data, not a bug.
2. Open a receipt. It shows the selected policy, the reasons for the decision, and where each number came from.
3. After an Allow on a SOL-to-JUP swap, open **Solana Devnet execution** in the receipt panel and run **Execute the gated swap on Devnet** with any Solana wallet set to Devnet (it needs a little Devnet SOL). Scripted version: `scripts/devnet-swap-e2e.mjs`.
4. For an integration, point an MCP client at `https://mint-sentinel.vercel.app/mcp`. The read-only tools are `check_token`, `gate_swap`, and `get_receipt`.

More detail: [demo walkthrough](docs/demo.md) and the [design notes](docs/gateprint-design.md).

## Evidence

| Item | Result |
|---|---|
| Tests | `npm test`: 34/34 passing (quote verification, policies, receipt signatures, MCP, rate limit, Devnet memo gate, gated swap, shared limiter) |
| Devnet | 5 finalized ALLOW-gated **swaps** (a real SPL Token-Swap trade of Devnet SOL into gJUP, receipt memo in the same transaction) plus 7 earlier ALLOW-gated memo transactions (both listed below); BLOCK/WARN receipts get HTTP 403 from the Devnet endpoints |
| External agent | [Run log](docs/agent-run-2026-12-14.md): two Allowed receipt references anchored on Devnet; one mismatched quote refused |
| Rate limit | Unit-tested (429 + `Retry-After` after the limit); `RateLimit-*` headers and `X-RateLimit-Scope` on every metered call. The counter lives in an Upstash Redis store (free plan, via the Vercel Marketplace), so it is shared across serverless instances; production reports `X-RateLimit-Scope: shared` and the 429 says so. Without a store it falls back to per instance and says that instead. Checked live on 15 Dec: counters fell monotonically across requests and parallel bursts got 429 + `Retry-After` |

## Devnet proof

### Gated swap (execution)

An ALLOW `gate_swap` receipt for a SOL swap into JUP unlocks one real swap on Solana Devnet. The server accepts only a fresh (under 10 minutes), correctly signed ALLOW receipt, builds the single transaction it permits (wrap SOL, swap in the Gateprint pool, unwrap, and a memo naming the receipt), and rebuilds it byte-for-byte before broadcasting. WARN and BLOCK receipts get HTTP 403.

Jupiter has no Devnet deployment, so the venue is a constant-product pool on the SPL Token-Swap program, seeded at the CoinGecko SOL/JUP price with gJUP, a Devnet mirror of JUP. The verdict that gates it is computed from live CoinGecko, Jupiter and Solana data. Input is capped at 0.01 Devnet SOL, which has no value. See [the run log](docs/devnet-swap-run-2026-12-15.md) for the command, unedited output and design notes.

Five finalized Devnet swaps (agent wallet `ByEFdW…p9Dd`, pool `88mfsR…DT53`):

1. [`5fpbCo…bLY4`](https://solscan.io/tx/5fpbCo8cqyE6g2rNCyo6d2x4Jke5fXq2Dyb2PoMg3BgwFpbMDZSMSXwukPgF2ycPQ7fkez2Z7Nwx32ezPFRybLY4?cluster=devnet)
2. [`4okAu9…YMks`](https://solscan.io/tx/4okAu9Ls3USvo36WWjvoeBuAVLK3K2p8cAw2y7JxtygnSVFEG5QmmpyYa6JUoeH1zDJpDYfJnVTf7apA7k5LYMks?cluster=devnet)
3. [`2HnMAh…JaNy`](https://solscan.io/tx/2HnMAhF9rZvwoyS1xBLzDiYibvjytsZRewXu2cWm6aCPbKzGcPsCB1NdmyK4AdrAXkDHjzF51Avv81oxPpF5JaNy?cluster=devnet)
4. [`2HDCA6…43rB`](https://solscan.io/tx/2HDCA6Qn11smN6rGzzuLZgKWKGAHrriPYLMvSJpV2DDXzkXSLeWHT7ZLRLGirfzXcrNt1dRbNuRCPF99nFFf43rB?cluster=devnet)
5. [`3rngFu…VZSf`](https://solscan.io/tx/3rngFuZbzbM3jiawZWTzyqXs1iFWG7P5wSf8ubgHuSrkKZUqusxdPSBgBtJTWbsFxy54Cg5jmpTkhRBFZ1UgVZSf?cluster=devnet)

The swap recorded in the v2 demo video, [`3kx4di…pGB4f`](https://solscan.io/tx/3kx4dibsnEZweHAZK5DmKDLJej4erhAFEUnW6yNJwBshBCa3MjCutod44gaw3bXPXYCZ8hrS2E3KkbCEJgbpGB4f?cluster=devnet), is a further finalized Devnet swap from the same deployment.

### Receipt anchor (memo only)

The earlier test flow also anchored seven Allowed receipt references in finalized Solana Devnet memos. It stays available as the "Only anchor the receipt" option. Those seven:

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

## Limitations

- An ALLOW means the evidence fell inside the selected policy. It is not a safety guarantee or permission to move funds.
- Rate limits (60 checks per minute per client by default, `RATE_LIMIT_PER_MIN`) are counted in a shared Upstash Redis store (`KV_REST_API_URL` and `KV_REST_API_TOKEN`, or `UPSTASH_REDIS_REST_*`). If the store is unreachable the limiter degrades to a per-instance count and reports `X-RateLimit-Scope: instance`, so a client spread across warm instances could then exceed the nominal limit. The limit is per client address, not per user. The evidence cache is per instance.
- Example verdicts (JUP allow, USDC warn, the BONK block described above) reflect live data on the day they were checked, not fixed outcomes.
- The Devnet swap is real but runs against a small Gateprint-seeded pool with a Devnet mirror token (JUP only), not Jupiter, because Jupiter has no Devnet. Input is capped at 0.01 Devnet SOL. Devnet is the demo network.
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
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Optional shared store for the rate limit and single-use swap receipts (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` also work; the Vercel Upstash integration sets the first pair). Without them limits are per instance |
| `PORT` | `4202` |

`npm run smoke:live` exercises the live adapter (fail-closed without a key; records observed decisions with one).

## Team and track

- **Track:** [AI Agents](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/), Long Tail hackathon (Superteam x CoinGecko).
- **Built by:** Godrich Armah ([RicheySon](https://github.com/RicheySon)) and [dcablorh](https://github.com/dcablorh), as the [commit history](https://github.com/dcablorh/MintSentinel/commits/main) shows.
- **Track specification:** [github.com/RicheySon/ideas/tree/main/tracks/02-ai-agents-firewall](https://github.com/RicheySon/ideas/tree/main/tracks/02-ai-agents-firewall)
- **Data attribution:** Data by CoinGecko API.
