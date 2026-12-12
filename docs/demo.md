# ≤3 min demo script (fail-closed, no CoinGecko key)

Judge path uses **fixture** mode. Do not invent live prices or live allow/warn.

## Prep

```sh
npm test
npm start          # http://127.0.0.1:4202
# second terminal optional:
npm run demo
```

## Storyboard

| Time | On camera |
|---|---|
| 0:00–0:20 | Agents get rekt by long-tail mints; Mint Sentinel is a **pre-execution** evidence gate, not the executor. |
| 0:20–0:55 | MCP (`npm run demo`) or console **Risky mint** + strict → **BLOCK**. Expand a metric; show reasons (authority, thin pool, etc.). |
| 0:55–1:35 | **Swap quote** → **ALLOW**; export Markdown/JSON receipt; note `executionAuthorized: false`. |
| 1:35–2:10 | Optional honesty beat: `npm run smoke:live` without key → **block** (“credentials are not configured”). Fail closed, no fixture fallback. |
| 2:10–2:45 | Footer + receipt line: **Data by CoinGecko API**. Live path uses CG Token Info / holders / pools / price + Solana RPC corroboration when keyed. |
| 2:45–3:00 | Close on grounded decisions; Analyst key unlocks live allow/warn later. |

## Exact requests

```sh
# Fixture block (with server running)
curl -sS http://127.0.0.1:4202/v1/check_token \
  -H 'Content-Type: application/json' \
  -d '{"mint":"11111111111111111111111111111113","policy":"strict"}'

# Fail-closed live without key
npm run smoke:live
```

## After Analyst key (out of this video if unbound)

```sh
GATE_MODE=live node --env-file=.env scripts/smoke-live.mjs
```

Observe (do not invent): USDC strict → block; USDC normal → warn; BONK normal → allow when evidence is complete and fresh.
