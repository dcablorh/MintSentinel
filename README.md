# Mint Sentinel

Pre-execution **agentic firewall** for the Long Tail **AI Agents** track: agents and humans propose a Solana mint or swap → the gate returns **allow / warn / block** with a cited receipt. An allow means evidence fell inside the selected policy; it is **not** authorization, a safety guarantee, or permission to move funds.

Built for [Long Tail AI Agents with CoinGecko data](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/).

---

## Setup

Requires **Node.js 22+**. No npm packages. No API key for the judge path.

```sh
git clone https://github.com/dcablorh/MintSentinel.git
cd MintSentinel
npm test
npm run demo      # MCP: synthetic block, then allow
npm start         # console http://127.0.0.1:4202
```

Copy `.env.example` → `.env` only if you enable live mode later. **Never** put `COINGECKO_API_KEY` in the client, README examples, or commits.

| Env (names only) | Default / notes |
|---|---|
| `GATE_MODE` | `fixture` (judge path) or `live` |
| `COINGECKO_API_KEY` | empty · server-only Analyst/Pro key |
| `COINGECKO_BASE_URL` | `https://pro-api.coingecko.com/api/v3` |
| `SOLANA_RPC_URL` | official mainnet RPC allowlist only |
| `PORT` | `4202` |

Live without a key **blocks** with a clear credentials message (`npm run smoke:live`). Market-based live allow/warn need a bound key — they are not fabricated.

---

## How CoinGecko API is used

CoinGecko is the **data core** of the live gate (not a badge). The browser never holds the key.

Live mode (when `GATE_MODE=live` and a server key is set) calls, per mint:

1. [Token Info](https://docs.coingecko.com/reference/token-info-contract-address) — mint/freeze authority, name, decimals  
2. [Top Token Holders](https://docs.coingecko.com/reference/top-token-holders-token-address) — top-10 wallet share + snapshot time  
3. [Top Pools](https://docs.coingecko.com/reference/top-pools-contract-address) — largest matching pool reserve + age  
4. [Onchain token price](https://docs.coingecko.com/reference/onchain-simple-price) — indicative USD + last-trade freshness  

Every figure on a live receipt cites **provider · endpoint · retrieved UTC** (and source timestamps where required). Failures, rate limits, stale holders/price, or missing fields **fail closed** (block). Fixture mode uses labeled synthetic mints and does **not** query CoinGecko.

Attribution (console + receipts): **Data by CoinGecko API**

Allowlist for future live demos: BONK, WSOL, USDC, USDT (`LIVE_ALLOWLIST` / live `GET /v1/config`).

---

## How Solana is used

- Inputs must decode as **32-byte base58** mint keys.  
- Live mode corroborates mint authority, freeze authority, and decimals via Solana [`getAccountInfo`](https://solana.com/developers/docs/rpc/http/getaccountinfo) (`jsonParsed`, `finalized`) against CoinGecko Token Info. Conflicts or missing proof **block**.  
- Network: **mainnet** RPC read-only (`api.mainnet.solana.com` / `api.mainnet-beta.solana.com`). No wallet connect, no signing, no tx build/submit in this slice.  
- `npm run smoke:solana` — keyless USDC mint account read (not a gate decision).

| Rule | Normal | Strict |
|---|---:|---:|
| Active mint or freeze authority | Warn | Block |
| Largest observed reserve below | $50,000 · warn | $250,000 · block |
| Top-ten wallet share above | 65% · warn | 45% · block |
| Pool age below | 24 hours · warn | 72 hours · block |
| Quote deviation above | 1.5% · warn | 0.8% · block |
| Missing / stale evidence, or swap without quote | Block | Block |

---

## Agent integration

stdio MCP: absolute path to `src/mcp.mjs`.

- `check_token` — `{ "mint": "<mint>", "policy": "strict" }`  
- `gate_swap` — `{ "mintIn", "mintOut", "amount", "quote": { "outAmount" }, "policy" }`  
- `get_receipt` — `{ "id" }`  

HTTP (same process): `POST /v1/check_token`, `POST /v1/gate_swap`, `GET /v1/receipts/{id}` (`?format=md`). Receipts are process-local (max 128). HTTP and MCP do not share a store.

---

## Screenshots

Place captures under `docs/screenshots/` (PNG) and link them here before Earn submit:

| Shot | File (placeholder) | Capture |
|---|---|---|
| Workbench idle | `docs/screenshots/01-workbench.png` | Hero + form; footer shows **Data by CoinGecko API** |
| Strict block | `docs/screenshots/02-block-risky.png` | Fixture **Risky mint** → BLOCK + reasons |
| Strict allow | `docs/screenshots/03-allow-quote.png` | Fixture **Swap quote** → ALLOW + receipt export |
| Fail-closed live | `docs/screenshots/04-live-no-key.png` | Optional: `GATE_MODE=live` without key → credentials block |

_Until those files exist, judges should run `npm start` and use the fixture chips._

---

## ≤3 min demo script (fail-closed, no API key)

See also [docs/demo.md](docs/demo.md).

| Time | Beat |
|---|---|
| 0:00–0:20 | Problem: agents spend on long-tail mints without a gate. Mint Sentinel sits **before** signature. |
| 0:20–0:55 | `npm run demo` or console **Risky mint** + strict → **BLOCK** with cited synthetic authorities / thin liquidity. Agent tools are the hero. |
| 0:55–1:35 | **Swap quote** → **ALLOW** under strict; show receipt + Markdown export; say execution is still disabled. |
| 1:35–2:10 | Optional: `GATE_MODE=live` / `npm run smoke:live` without key → **fail-closed BLOCK** (credentials). No invented live prices. |
| 2:10–2:45 | Point at attributions: **Data by CoinGecko API**; Solana RPC cross-check when live. |
| 2:45–3:00 | Close: grounded allow/warn/block; live market allow/warn when Analyst key is bound later. |

---

## Deploy / public URL

HTTP binds **localhost only** by design (no public multi-tenant hardening yet).

**Judge path:** clone + `npm start` → http://127.0.0.1:4202  

Optional static fixture preview (no secrets, no network):

```sh
node scripts/build-private-preview.mjs preview
# serve preview/ with any static HTTP server
```

No production public deploy is claimed in this README until a host URL is added here.

---

## What’s new since 1 Dec

Greenfield Dec 10–11: fixture gate + MCP/HTTP tools, console workbench, fail-closed live CoinGecko adapter + allowlist + `smoke:live`, Solana mint corroboration, submission-oriented README. Live allow/warn evidence deferred until Analyst key is bound (Royale deferred).

---

## Honesty / non-goals

- Fixture results are synthetic. Live without a key only proves fail-closed block.  
- No signing demo, no mainnet value claims, no Builder Kit reskin.  
- Track: AI Agents only.

[Track specs](https://github.com/RicheySon/ideas/tree/main/tracks/02-ai-agents-firewall) · [Earn listing](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/)
