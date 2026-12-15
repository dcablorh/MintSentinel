# Gated Devnet swap: production runs (Dec 15, 2026)

`scripts/devnet-swap-e2e.mjs` behaves like an agent host plus a wallet. It asks the live Gateprint deployment to gate a SOL to JUP swap, **refuses to execute unless the receipt is ALLOW**, then asks the server for the one transaction that receipt unlocks, signs it with a Devnet-only keypair, submits it, and waits for finalization.

Command (key kept outside the repo; no mainnet funds are involved):

```sh
BASE_URL=https://mint-sentinel.vercel.app DEVNET_KEYPAIR=/path/outside/the/repo/agent.json node scripts/devnet-swap-e2e.mjs JUP
```

Unedited output (times are UTC). The agent wallet is `ByEFdWzzesp5rPf1hnMqYVf9UheTnGrNJeR57Dq9p9Dd`; the pool is the Gateprint SOL/gJUP pool `88mfsRLGgZaUnpDqog3fHjJrdSnXigbJ2iMzX6BfDT53`.

```text
2026-12-15T13:43:53.194Z agent wallet (Devnet only) ByEFdWzzesp5rPf1hnMqYVf9UheTnGrNJeR57Dq9p9Dd
2026-12-15T13:43:55.087Z gate_swap JUP -> ALLOW | reasons: none | receipt aee4f61b-af56-414a-bf90-99c5b762550e
2026-12-15T13:43:55.435Z Devnet venue gJUP pool 88mfsRLGgZaUnpDqog3fHjJrdSnXigbJ2iMzX6BfDT53 reserves 312119997 lamports / 86994791 raw
2026-12-15T13:43:56.506Z prepared: SOL -> gJUP (Devnet mirror of JUP) | in 0.006242399 SOL | expected out 1700762 raw | min out 1666747
2026-12-15T13:43:57.779Z submit 200 {"cluster":"devnet","kind":"gated-swap","broadcast":true,"signature":"2HnMAhF9rZvwoyS1xBLzDiYibvjytsZRewXu2cWm6aCPbKzGcPsCB1NdmyK4AdrAXkDHjzF51Avv81oxPpF5JaNy","confirmationStatus":"finalized","failed":false,"explorer":"https://explorer.solana.com/tx/2HnMAhF9rZvwoyS1xBLzDiYibvjytsZRewXu2cWm6aCPbKzGcPsCB1NdmyK4AdrAXkDHjzF51Avv81oxPpF5JaNy?cluster=devnet","amountInLamports":"6242399","pool":"88mfsRLGgZaUnpDqog3fHjJrdSnXigbJ2iMzX6BfDT53","symbol":"gJUP"}
2026-12-15T13:43:58.003Z finalized 2HnMAhF9rZvwoyS1xBLzDiYibvjytsZRewXu2cWm6aCPbKzGcPsCB1NdmyK4AdrAXkDHjzF51Avv81oxPpF5JaNy https://explorer.solana.com/tx/2HnMAhF9rZvwoyS1xBLzDiYibvjytsZRewXu2cWm6aCPbKzGcPsCB1NdmyK4AdrAXkDHjzF51Avv81oxPpF5JaNy?cluster=devnet
2026-12-15T13:43:58.225Z Devnet gJUP balance before 3.503941 after 5.204703

# strict policy (the gate refuses)
2026-12-15T13:44:08.875Z agent wallet (Devnet only) ByEFdWzzesp5rPf1hnMqYVf9UheTnGrNJeR57Dq9p9Dd
2026-12-15T13:44:09.554Z gate_swap JUP -> BLOCK | reasons: concentrated_holders, young_pool, concentrated_holders | receipt ed13c22f-a5d1-47d1-9173-482c2ae7e07e
2026-12-15T13:44:09.554Z REFUSE to execute: Gateprint did not allow this swap.

# normal policy
2026-12-15T13:44:09.632Z agent wallet (Devnet only) ByEFdWzzesp5rPf1hnMqYVf9UheTnGrNJeR57Dq9p9Dd
2026-12-15T13:44:10.191Z gate_swap JUP -> ALLOW | reasons: none | receipt cbf80045-e8e3-462b-b1eb-c9598ed5a398
2026-12-15T13:44:10.469Z Devnet venue gJUP pool 88mfsRLGgZaUnpDqog3fHjJrdSnXigbJ2iMzX6BfDT53 reserves 318362393 lamports / 85294029 raw
2026-12-15T13:44:11.502Z prepared: SOL -> gJUP (Devnet mirror of JUP) | in 0.006367247 SOL | expected out 1667512 raw | min out 1634162
2026-12-15T13:44:13.894Z submit 200 {"cluster":"devnet","kind":"gated-swap","broadcast":true,"signature":"2HDCA6Qn11smN6rGzzuLZgKWKGAHrriPYLMvSJpV2DDXzkXSLeWHT7ZLRLGirfzXcrNt1dRbNuRCPF99nFFf43rB","confirmationStatus":"finalized","failed":false,"explorer":"https://explorer.solana.com/tx/2HDCA6Qn11smN6rGzzuLZgKWKGAHrriPYLMvSJpV2DDXzkXSLeWHT7ZLRLGirfzXcrNt1dRbNuRCPF99nFFf43rB?cluster=devnet","amountInLamports":"6367247","pool":"88mfsRLGgZaUnpDqog3fHjJrdSnXigbJ2iMzX6BfDT53","symbol":"gJUP"}
2026-12-15T13:44:14.089Z finalized 2HDCA6Qn11smN6rGzzuLZgKWKGAHrriPYLMvSJpV2DDXzkXSLeWHT7ZLRLGirfzXcrNt1dRbNuRCPF99nFFf43rB https://explorer.solana.com/tx/2HDCA6Qn11smN6rGzzuLZgKWKGAHrriPYLMvSJpV2DDXzkXSLeWHT7ZLRLGirfzXcrNt1dRbNuRCPF99nFFf43rB?cluster=devnet
2026-12-15T13:44:14.284Z Devnet gJUP balance before 5.204703 after 6.872215
```

The browser path was also run end to end against the same deployment with a Devnet test wallet (Wallet Standard `signTransaction`), which produced 3rngFu…VZSf: [view](https://solscan.io/tx/3rngFuZbzbM3jiawZWTzyqXs1iFWG7P5wSf8ubgHuSrkKZUqusxdPSBgBtJTWbsFxy54Cg5jmpTkhRBFZ1UgVZSf?cluster=devnet).

## What the swap transaction contains

One legacy transaction, rebuilt byte-for-byte by the server before it is broadcast: create the wrapped-SOL and gJUP token accounts if missing, wrap the input SOL, SPL Token-Swap `Swap` in the Gateprint pool, unwrap, and a Memo that carries the receipt id, decision and SHA-256 digest. Any other instruction, or a signature that does not verify, is refused.

## Why Devnet uses a seeded pool

Jupiter is mainnet-only. The Devnet venue is a constant-product pool on the SPL Token-Swap program (deployed on Devnet) that pairs wrapped SOL with gJUP, a Devnet mirror of JUP minted for this project. The pool was seeded at the CoinGecko SOL/JUP price on Dec 15 (0.3 Devnet SOL against about 90.5 gJUP), and the mainnet verdict for the real JUP pair is what unlocks it. The input is capped at 0.01 Devnet SOL and at 2% of the pool's SOL reserve.

Pool initialization: [5dit3N…bPut](https://solscan.io/tx/5dit3NZmqHtSHAksHGdkoFDeVvs4Di18cNoTSBhj7DrWZsHiDBbCj312vExQUKjoEzogTJASPz1CmNrgP1kDbPut?cluster=devnet).
