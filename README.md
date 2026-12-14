# Gateprint

**Submission description:** Give a Solana agent a policy check before it asks anyone to sign. Gateprint independently rechecks proposed swaps and returns a signed receipt with the evidence behind its decision.

**Track:** [AI Agents](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/)

## 60-second judge tour (no clone, no key)

Paste these into a terminal. Each call hits the hosted MCP at https://mint-sentinel.vercel.app/mcp.

```sh
MCP=https://mint-sentinel.vercel.app/mcp
SOL=So11111111111111111111111111111111111111112; BONK=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263

# 1. ALLOW: 0.05 SOL -> BONK. The server fetches its own Jupiter route and values it with CoinGecko prices.
curl -s $MCP -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"gate_swap","arguments":{"mintIn":"'$SOL'","mintOut":"'$BONK'","amount":"50000000","policy":"normal"}}}'

# 2. BLOCK: same swap, but the "agent" claims a quote that disagrees with CoinGecko and with the Jupiter route.
#    Expect decision "block" with execution_gap, quote_route_mismatch and quote_deviation_severe.
curl -s $MCP -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"gate_swap","arguments":{"mintIn":"'$SOL'","mintOut":"'$BONK'","amount":"50000000","policy":"normal","quote":{"outAmount":"1000"}}}}'

# 3. Verify a receipt: copy "receiptToken" from either reply. Any instance re-checks the HMAC signature.
curl -s $MCP -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_receipt","arguments":{"token":"PASTE_RECEIPT_TOKEN"}}}'
```

All three were run against the live deployment on Dec 14, 2026 (20:10 GMT): step 1 returned **allow** (route within about 0.6% of the CoinGecko valuation), step 2 returned **block** (`execution_gap`, `quote_deviation_severe`, `quote_route_mismatch`), and step 3 returned the verified receipt with its Markdown. Live market values change, so your numbers will differ.

### On-chain proof: an ALLOW receipt anchored on Solana Devnet

| | |
|---|---|
| Transaction (finalized) | [`2c3aCB…pp8Y` on Solscan (Devnet)](https://solscan.io/tx/2c3aCBrCkcg2ZFrVpBWVmQbmokpzrgdvAoiJ18AePjrmPMaD7S3XmokYPH147wsjyj3Q9iomHhtPjuFexZgypp8Y?cluster=devnet) |
| Memo | `Mint Sentinel receipt 304926c7-852d-4e70-9006-c37a59da6982 decision=allow mode=live tool=check_token sha256=ae3ec0535ec2230dee874f99951ff76d` |
| Receipt | Live `check_token` on BONK, normal policy, decision **ALLOW** (Dec 14, 2026) |
| Signer | `2pmLm1pueGsSaL8C89AvZinmbA3Rc7T2P5twvZmCJQG7`, a fresh Devnet-only test wallet funded from a public devnet faucet. It signed the unsigned memo transaction that `POST /v1/devnet/prepare` built; `POST /v1/devnet/submit` verified the signature, payer, program and memo before relaying it. |

All 7 ALLOW-receipt memos landed during testing on Dec 14, 2026 (all finalized; one from the manual run above, six from the external agent below):

1. [`2c3aCB…pp8Y`](https://solscan.io/tx/2c3aCBrCkcg2ZFrVpBWVmQbmokpzrgdvAoiJ18AePjrmPMaD7S3XmokYPH147wsjyj3Q9iomHhtPjuFexZgypp8Y?cluster=devnet)
2. [`2sZaQ9…Uj5F`](https://solscan.io/tx/2sZaQ9HDoVwGbUCMY1m7fke2qceaMVfx7VEZgB3QuqY1nXAVF73LmxepGnXAeZXBVdnGxPXphFS11qD7hX8rUj5F?cluster=devnet)
3. [`3kfKM9…QKMe`](https://solscan.io/tx/3kfKM97qKNysmvkeMmkoDqmap6SfvjUUAUKHMbvA33Am65Zy4HgCAtiUgnAKc8oCwQ4ByyrkwMi8XQDikLSPQKMe?cluster=devnet)
4. [`3uP7D6…bcdy`](https://solscan.io/tx/3uP7D6oR9mzxWpEmGUY5TVmq77XVwcV6TAbJorHAFC55jqNTBazEtredZNCVppSQbTN2qLiSmsPCa89khXm8bcdy?cluster=devnet)
5. [`5KkeRs…JLrD`](https://solscan.io/tx/5KkeRsVk2Nj2a68Ny4F5Y67HrNHbqyhx69XfBMSLyp4tcbE8RBmNEhMYZvd61bmHdGYGNqc3wPXRXbNSE8srJLrD?cluster=devnet)
6. [`5hRtm8…iHQs`](https://solscan.io/tx/5hRtm8rJhXQBAs1CV5FdDFGdkWmd1vaFRScsW5hpaD6MSavJnhxJHjddZeotFNjFtLN8iBeWtzSWSbMKUxjxiHQs?cluster=devnet)
7. [`sBub97…nLhc`](https://solscan.io/tx/sBub97yimfYFhdTMoSrmuotgGg3UM21NFEyMs3roFULi9jUTzeioJ7jFP8Qfm4EbZT4jWfKoQpMsEBWoaghnLhc?cluster=devnet)

The memo program only carries the receipt reference. No funds moved, and a BLOCK or WARN receipt gets HTTP 403 from `/v1/devnet/prepare`.

### An external agent acting on its own

[`scripts/external-agent.mjs`](scripts/external-agent.mjs) is a separate MCP client, not part of the server. It plans three swaps, asks the hosted gate before each one, executes (anchors the receipt on Devnet) only on ALLOW and refuses the rest. The [unedited run log from Dec 14, 2026](docs/agent-run-2026-12-14.md) shows two ALLOWs that it executed ([tx 1](https://solscan.io/tx/5KkeRsVk2Nj2a68Ny4F5Y67HrNHbqyhx69XfBMSLyp4tcbE8RBmNEhMYZvd61bmHdGYGNqc3wPXRXbNSE8srJLrD?cluster=devnet), [tx 2](https://solscan.io/tx/5hRtm8rJhXQBAs1CV5FdDFGdkWmd1vaFRScsW5hpaD6MSavJnhxJHjddZeotFNjFtLN8iBeWtzSWSbMKUxjxiHQs?cluster=devnet)) and one BLOCK on a tampered quote that it refused.

```sh
node scripts/external-agent.mjs                                   # decisions only, no wallet needed
DEVNET_KEYPAIR=/path/to/devnet-keypair.json node scripts/external-agent.mjs   # also anchors ALLOW receipts on Devnet
```

### Abuse limits on the public gate

`POST /mcp` tool calls and `POST /v1/check_token` / `/v1/gate_swap` are rate limited per client (default 60 checks per minute, `RATE_LIMIT_PER_MIN`), with `RateLimit-*` headers and HTTP 429 plus `Retry-After` when exceeded. `initialize` and `tools/list` are free. CoinGecko and Solana evidence for a mint is cached for 30 s, so an agent retrying the same mint does not spend CoinGecko quota on every call. Both are per serverless instance (best effort, no shared store).

## Why this matters

An agent can show a plausible swap quote without proving where it came from. A team building a wallet assistant or treasury bot can call Gateprint to compare the proposed output against independent pricing and a Jupiter route. The application receives a result it can enforce before opening a signing prompt.

| What the judge can check | How to verify |
|---|---|
| Evidence before approval | Pick a live mint such as JUP, JitoSOL or PYUSD, or paste a mint. Compare the receipt with the selected policy. |
| The agent cannot make its own quote authoritative | Run the MCP walkthrough. Compare the server-valued proposal with the deliberately worsened quote. A quote that cannot be independently priced stays blocked or unavailable. |
| The decision travels with its sources | Open the signed receipt in a second tab and download Markdown. Check the verdict, reasons, sources and timestamps. |

**If the demo is unavailable:** Use the [walkthrough](docs/demo.md) and [archived evidence](docs/screenshots/README.md). Run `npm test` for quote verification, receipt signatures, MCP and Devnet gate checks. The review starts in the [policy service](src/service.mjs), [provider adapter](src/research.mjs) and [Devnet proof code](src/devnet.mjs).

### Live browser evidence

These captures show the hosted app with live data at the time of testing. Market values can change.

[Landing page](docs/screenshots/judge-landing.jpg) · [Live receipt](docs/screenshots/judge-live-receipt.jpg)

### How CoinGecko API is used

CoinGecko market and token data drive liquidity, concentration and independent valuation.

### How Solana is used

Solana RPC checks mint and freeze authorities. Jupiter supplies the live route. Gateprint exposes its checks through MCP and REST. Its receipt uses an off-chain HMAC signature. An optional Devnet wallet proof is separate and requires an ALLOW receipt and the wallet owner's signature.

**Deployed program used by the project:** SPL Memo on Solana Devnet, `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`. The optional proof uses this existing program to carry a receipt reference. Gateprint owns the off-chain policy code. [Devnet Explorer](https://explorer.solana.com/address/MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr?cluster=devnet)

### Built during the December 1–15 window

Independent quote verification against Jupiter and CoinGecko, a hosted MCP walkthrough, signed stateless receipts and the optional ALLOW-gated Devnet proof.

**Judging focus:** Run the repeatable MCP sequence. Show the independent quote, why an altered quote is blocked and what remains unavailable when evidence is missing.

**Pitch:** “A Solana agent should be able to explain a swap before it asks for a signature. Gateprint verifies the quote independently and gives the operator a receipt they can audit.”

Gateprint is the working name of this redesigned MintSentinel interface. The repository, established API/MCP names and earlier hosted deployment are unchanged. No trademark clearance is claimed.

Pre-execution **agentic firewall** for the Long Tail **AI Agents** track. An AI agent (or a human) proposes a Solana mint or swap; Gateprint pulls live CoinGecko evidence, corroborates mint fields on Solana, **re-values the swap quote itself**, and returns **allow / warn / block** with an HMAC-signed, source-cited receipt. An allow means the evidence fell inside the selected policy; it is **not** authorization, a safety guarantee, or permission to move funds.

Built for [Long Tail AI Agents with CoinGecko data](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/).

| | |
|---|---|
| **Live app** | https://mint-sentinel.vercel.app (live mode, CoinGecko key held server-side only) |
| **Hosted MCP** | `POST https://mint-sentinel.vercel.app/mcp` (JSON-RPC 2.0: `initialize`, `tools/list`, `tools/call`) |
| **REST** | `POST /v1/check_token`, `POST /v1/gate_swap`, `GET /v1/receipts/{receiptToken}` |
| **Agent demo** | Click **Run agent walkthrough** on the live app |

---

## Point your agent at the hosted MCP

No clone, no install, no API key on the client. Any MCP client that speaks HTTP JSON-RPC can call it directly:

```sh
# List tools
curl -s https://mint-sentinel.vercel.app/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Check a token (BONK) under the normal policy
curl -s https://mint-sentinel.vercel.app/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"check_token","arguments":{"mint":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","policy":"normal"}}}'

# Gate a swap: 0.05 SOL -> BONK. Omit "quote" and the server fetches a Jupiter route itself;
# pass {"quote":{"outAmount":"..."}} and the server re-checks your number instead of trusting it.
curl -s https://mint-sentinel.vercel.app/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"gate_swap","arguments":{"mintIn":"So11111111111111111111111111111111111111112","mintOut":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","amount":"50000000","policy":"normal"}}}'
```

MCP client config (clients that support remote HTTP servers):

```json
{ "mcpServers": { "mint-sentinel": { "url": "https://mint-sentinel.vercel.app/mcp" } } }
```

| Tool | Arguments | Returns |
|---|---|---|
| `check_token` | `{ mint, policy?: "strict"\|"normal", thresholds? }` | Decision, reasons, cited evidence, `receiptToken`, `permalink` |
| `gate_swap` | `{ mintIn, mintOut, amount, quote?: { outAmount }, policy?, thresholds? }` | Same, plus `quoteAssessment` with the independent CoinGecko valuation and Jupiter route check |
| `get_receipt` | `{ token }` | Verified receipt JSON + Markdown (works on any server instance) |

The endpoint is stateless JSON-RPC over HTTP POST (batch of up to 10 supported; notifications return 202; `GET /mcp` returns 405 because there is no SSE stream). CORS is open because every tool is read-only. A local stdio server is also included: `node src/mcp.mjs`.

---

## Verified live results (Dec 12, 2026, against https://mint-sentinel.vercel.app)

| Request | Decision | What drove it |
|---|---|---|
| `check_token` BONK, normal | **ALLOW** | Mint + freeze authority revoked (Solana RPC and CoinGecko Token Info agree), holders, pool reserve/age and fresh price within policy |
| `check_token` USDC, strict | **BLOCK** | Active mint and freeze authority |
| `check_token` USDC, normal | **WARN** | Same evidence, normal policy flags instead of blocking |
| `gate_swap` 0.05 SOL → BONK, no caller quote, normal | **ALLOW** | Server-fetched Jupiter route within about 0.3% of the CoinGecko valuation |
| `gate_swap` same swap, caller quote 15% below the route | **BLOCK** | `quote_deviation_severe` (block), `execution_gap`, `quote_route_mismatch` |
| `GET /v1/receipts/{token}` repeated across requests | 200, verified | Stateless HMAC receipt, no in-memory store |
| `POST /v1/devnet/prepare` with a BLOCK receipt | 403 locked | Devnet proof only unlocks on ALLOW |
| ALLOW receipt → prepare → sign → `/v1/devnet/submit` (Dec 14) | Landed, finalized | [Solscan Devnet tx](https://solscan.io/tx/2c3aCBrCkcg2ZFrVpBWVmQbmokpzrgdvAoiJ18AePjrmPMaD7S3XmokYPH147wsjyj3Q9iomHhtPjuFexZgypp8Y?cluster=devnet) |

Live outcomes depend on current market data and are never fabricated. Missing data shows as **Unavailable** and fails closed.

---

## How the gate decides

### 1. Token evidence (CoinGecko + Solana)

Per mint, server-side only (the browser never holds the key):

1. [Token Info](https://docs.coingecko.com/reference/token-info-contract-address): mint/freeze authority, name, decimals
2. [Top Token Holders](https://docs.coingecko.com/reference/top-token-holders-token-address): top-10 wallet share + snapshot time
3. [Top Pools](https://docs.coingecko.com/reference/top-pools-contract-address): largest matching pool reserve + age
4. [Onchain token price](https://docs.coingecko.com/reference/onchain-simple-price) (with [trades](https://docs.coingecko.com/reference/pool-trades-contract-address) fallback for freshness): indicative USD price
5. Solana [`getAccountInfo`](https://solana.com/developers/docs/rpc/http/getaccountinfo) (`jsonParsed`, `finalized`, mainnet): mint authority, freeze authority and decimals, cross-checked against CoinGecko. Conflicts or missing proof **block**.

### 2. Independent quote verification (no blind trust in the caller)

`gate_swap` never accepts the agent's number at face value:

- **CoinGecko valuation:** expected output = input amount × input USD price ÷ output USD price, decimal-normalized from the cited CoinGecko and Solana figures.
- **Jupiter route check:** the server requests a live read-only quote from the Jupiter Swap API (`lite-api.jup.ag/swap/v1/quote`) for the same pair and amount. No swap transaction is requested.
- **Rules:** caller output vs CoinGecko beyond policy → `execution_gap`; caller vs Jupiter route beyond policy → `quote_route_mismatch`; route price impact beyond policy → `route_price_impact`; more than max(5%, 5× policy) from CoinGecko → `quote_deviation_severe` (**block under every policy**). If the route quote is unavailable, the receipt says so and warns (`quote_unverified`).
- No caller quote? The server uses the Jupiter route as the proposal and values it against CoinGecko.
- The receipt includes the full independent valuation (prices, decimals, expected raw output, route output, deviations, route labels, endpoints, timestamps).

| Rule | Normal | Strict |
|---|---:|---:|
| Active mint or freeze authority | Warn | Block |
| Largest observed reserve below | $50,000 · warn | $250,000 · block |
| Top-ten wallet share above | 65% · warn | 45% · block |
| Pool age below | 24 hours · warn | 72 hours · block |
| Quote vs CoinGecko / vs Jupiter route / route impact above | 1.5% · warn | 0.8% · block |
| Quote more than max(5%, 5× policy) from CoinGecko | Block | Block |
| Missing / stale / conflicting evidence | Block | Block |

### 3. Signed, stateless receipts

Every response carries `receiptToken` = `ms1.<base64url(deflate(JSON))>.<base64url(HMAC-SHA256)>` and a `permalink` (`/v1/receipts/{receiptToken}`, add `?format=md` for Markdown). Any serverless instance verifies the token with the server-held signing secret (`RECEIPT_SIGNING_SECRET`), so permalinks do not 404 on cold Vercel instances, and any edit to the payload or signature is rejected.

### 4. Execution gate + Solana Devnet proof (ALLOW only)

When a receipt is **ALLOW**, the receipt panel unlocks **Connect Solana wallet & sign Devnet proof**:

1. The browser discovers a Wallet Standard wallet (Phantom, Solflare, Backpack) or an injected provider.
2. `POST /v1/devnet/prepare` verifies the receipt token, refuses anything that is not ALLOW (HTTP 403), and builds an unsigned **Solana Devnet** memo transaction anchoring the receipt ID, decision and token digest. It moves no funds.
3. The wallet signs it (`solana:signTransaction`, chain `solana:devnet`); `POST /v1/devnet/submit` verifies the ed25519 signature, fee payer, program and memo server-side before relaying it to Devnet and returning the Explorer link. Landing the memo needs a little Devnet SOL for the fee ([faucet.solana.com](https://faucet.solana.com)).
4. Wallets with only `signMessage` sign the exact memo text instead, verified by `POST /v1/devnet/verify_message` (off-chain attestation; nothing broadcast).

WARN and BLOCK keep the button disabled in the UI, and the server enforces the same rule.

Attribution (console, receipts, agent demo): **Data by CoinGecko API**

---

## Autonomous agent demo (on the live app)

**Run agent walkthrough** drives the hosted `/mcp` endpoint from the browser exactly as an external agent would:

1. **Agent intent:** "Swap 0.05 SOL for BONK under the normal policy."
2. **Connect to hosted MCP:** `initialize` + `tools/list`
3. **check_token** on BONK
4. **gate_swap** with no caller quote: the server fetches a Jupiter route and values it with CoinGecko
5. **Adversarial probe:** a compromised agent submits a quote 15% worse than the route, and Gateprint blocks it
6. **CoinGecko-cited decision receipt** rendered in the receipt panel (signed permalink, Markdown export)
7. **Execution gate:** unlocked only on ALLOW, which opens the Devnet signing proof

Fixture mode (local, no key) runs the same flow on labeled synthetic mints.

---

## Setup (local)

Requires **Node.js 22+**. No npm packages.

```sh
git clone https://github.com/dcablorh/MintSentinel.git
cd MintSentinel
cp .env.example .env   # add your own CoinGecko key for live mode (server-side only); npm start reads .env
npm test          # 26 tests
npm run demo      # stdio MCP: synthetic block, then allow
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

---

## Screenshots

Current Gateprint interface, captured from https://mint-sentinel.vercel.app on Dec 14, 2026 (about 20:28 GMT) with live data:

| Shot | What it shows |
|---|---|
| [`gateprint-01-landing.png`](docs/screenshots/gateprint-01-landing.png) | Landing and workbench in live mode |
| [`gateprint-02-receipt.png`](docs/screenshots/gateprint-02-receipt.png) | BONK under the **strict** preset: BLOCK because the largest observed pool reserve is below the strict floor, with every figure's source and "Data by CoinGecko API" |
| [`gateprint-03-agent-walkthrough.png`](docs/screenshots/gateprint-03-agent-walkthrough.png) | In-app agent walkthrough over the hosted MCP: ALLOW, tampered-quote BLOCK, signed receipt, execution gate |

![Gateprint receipt](docs/screenshots/gateprint-02-receipt.png)
![Gateprint agent walkthrough](docs/screenshots/gateprint-03-agent-walkthrough.png)

Earlier captures:

The numbered captures below are historical reference from the earlier MintSentinel release, not current Gateprint or live-verification evidence. See [the design and QA notes](docs/gateprint-design.md) for this review candidate.

Captured at 1440×900 from https://mint-sentinel.vercel.app with live CoinGecko, Jupiter and Solana RPC evidence.

| Shot | File | What it shows |
|---|---|---|
| Workbench | [`01-workbench.png`](docs/screenshots/01-workbench.png) | Live mode, **Run agent walkthrough** entry point |
| Strict block | [`02-block-risky.png`](docs/screenshots/02-block-risky.png) | USDC under **strict** → BLOCK (active mint + freeze authority), execution gate locked |
| Allow + quote verification | [`03-allow-quote.png`](docs/screenshots/03-allow-quote.png) | 0.05 SOL → BONK → ALLOW with the independent CoinGecko valuation, Jupiter route check and unlocked Devnet gate |
| Agent demo | [`04-agent-demo.png`](docs/screenshots/04-agent-demo.png) | Seven-step agent run over hosted MCP, including the blocked tampered quote |

![Workbench](docs/screenshots/01-workbench.png)
![Strict block](docs/screenshots/02-block-risky.png)
![Allow with quote verification](docs/screenshots/03-allow-quote.png)
![Agent demo](docs/screenshots/04-agent-demo.png)

---

## Deploy

**Production:** https://mint-sentinel.vercel.app (Vercel, `api/index.mjs` adapter + `vercel.json`). Server env: `GATE_MODE=live`, `COINGECKO_API_KEY` (sensitive), `COINGECKO_BASE_URL`, `RECEIPT_SIGNING_SECRET` (sensitive).

Locally the HTTP server binds **localhost only**. On Vercel, requests are accepted only for the deployment's own hostnames (`VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, optional `PUBLIC_HOSTS`). Browser routes keep a same-origin check; `/mcp` is open to agents on any origin because it is read-only.

See [docs/demo.md](docs/demo.md) for the ≤3 min demo script.

---

## Honesty / non-goals

- Gateprint never signs, swaps or moves mainnet funds. The only transaction it builds is an optional, ALLOW-gated **Devnet** memo that the user's own wallet signs.
- Fixture results are synthetic and labeled as such. Live results come from the cited sources at request time.
- Track: AI Agents.

[Track specs](https://github.com/RicheySon/ideas/tree/main/tracks/02-ai-agents-firewall) · [Earn listing](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data/)
