// One-time Devnet setup for the gated swap venue: mints a Devnet mirror of a mainnet token and seeds an SPL Token-Swap
// constant-product pool (wSOL / mirror) priced from live CoinGecko data. Devnet only. Keys stay outside the repo.
//
//   DEPLOYER_KEYPAIR=/path/outside/repo/deployer.json SEED_SOL=0.5 node scripts/devnet-pool-setup.mjs JUP
//
// Prints (and merges into src/devnet-pools.json) the public pool addresses. Needs ~SEED_SOL + 0.02 Devnet SOL.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import * as t from '../src/solana-tx.mjs';

const RPC = process.env.SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com';
const KEYDIR = process.env.POOL_KEYDIR || dirname(process.env.DEPLOYER_KEYPAIR || '/tmp/x') + '/pool-keys';
const OUT = new URL('../src/devnet-pools.json', import.meta.url);
const TOKENS = {
  JUP: { mainnetMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', mainnetSymbol: 'JUP', symbol: 'gJUP', decimals: 6, cgId: 'jupiter-exchange-solana' },
  BONK: { mainnetMint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', mainnetSymbol: 'BONK', symbol: 'gBONK', decimals: 5, cgId: 'bonk' }
};
// The Devnet Token-Swap program is a production build: it only accepts pools whose pool-fee account is owned by the program's
// fee address and whose host fee is exactly 20/100 (no signature from that address is needed to own a token account).
const PROGRAM_FEE_OWNER = 'HfoTxFR1Tm6kGmWgYWD6J7YHVy1UwqSULUGVLXkJqaKN';
const FEES = [25n, 10000n, 5n, 10000n, 0n, 0n, 20n, 100n];

async function rpc(method, params) {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error).slice(0, 1500));
  return j.result;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function send(instructions, signers) {
  const { value: { blockhash } } = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const tx = t.signTransaction(t.compileMessage({ feePayer: signers[0].publicKey, blockhash, instructions }), signers);
  const sig = await rpc('sendTransaction', [tx.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
  for (let i = 0; i < 60; i++) {
    const { value } = await rpc('getSignatureStatuses', [[sig]]);
    if (value[0]?.err) throw new Error('tx failed ' + JSON.stringify(value[0].err) + ' ' + sig);
    if (value[0]?.confirmationStatus === 'finalized' || value[0]?.confirmationStatus === 'confirmed') return sig;
    await sleep(1200);
  }
  throw new Error('timeout ' + sig);
}
function key(name) {
  mkdirSync(KEYDIR, { recursive: true, mode: 0o700 });
  const p = KEYDIR + '/' + name + '.json';
  if (existsSync(p)) return t.keypairFromSecret(Buffer.from(JSON.parse(readFileSync(p, 'utf8'))));
  const kp = t.generateKeypair();
  writeFileSync(p, JSON.stringify([...kp.secretKey]), { mode: 0o600 });
  return kp;
}
const exists = async a => (await rpc('getAccountInfo', [a, { commitment: 'confirmed', dataSlice: { offset: 0, length: 0 } }])).value !== null;

async function priceRatio(cgId) {
  const base = (process.env.COINGECKO_BASE_URL || 'https://pro-api.coingecko.com/api/v3').replace(/\/$/, '');
  const headers = process.env.COINGECKO_API_KEY ? { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY } : {};
  const r = await fetch(base + '/simple/price?ids=solana,' + cgId + '&vs_currencies=usd', { headers });
  if (!r.ok) throw new Error('CoinGecko price HTTP ' + r.status);
  const j = await r.json();
  return { solUsd: j.solana.usd, tokUsd: j[cgId].usd, tokensPerSol: j.solana.usd / j[cgId].usd };
}

const symbol = (process.argv[2] || 'JUP').toUpperCase();
const cfg = TOKENS[symbol];
if (!cfg) throw new Error('Unknown token ' + symbol);
const deployer = t.keypairFromSecret(Buffer.from(JSON.parse(readFileSync(process.env.DEPLOYER_KEYPAIR, 'utf8'))));
const seedLamports = BigInt(Math.round(Number(process.env.SEED_SOL || '0.5') * 1e9));
const p = await priceRatio(cfg.cgId);
const seedTokens = BigInt(Math.round(Number(seedLamports) / 1e9 * p.tokensPerSol * 10 ** cfg.decimals));
console.log('deployer', deployer.publicKey, 'price: 1 SOL =', p.tokensPerSol.toFixed(2), cfg.mainnetSymbol, '(CoinGecko), seeding', Number(seedLamports) / 1e9, 'SOL +', Number(seedTokens) / 10 ** cfg.decimals, cfg.symbol);

const mint = key(symbol + '-mint'), swap = key(symbol + '-swap'), poolMint = key(symbol + '-poolmint');
const vaultSol = key(symbol + '-vaultsol'), vaultTok = key(symbol + '-vaulttok'), fee = key(symbol + '-fee2'), dest = key(symbol + '-dest');
const { address: authority, bump } = t.findProgramAddress([t.base58Decode(swap.publicKey)], t.TOKEN_SWAP_PROGRAM);
const rent = n => rpc('getMinimumBalanceForRentExemption', [n]);
const [rentMint, rentAcct, rentSwap] = await Promise.all([rent(82), rent(165), rent(324)]);
const deployerAta = t.associatedTokenAddress(deployer.publicKey, mint.publicKey);
const sigs = [];

if (!(await exists(mint.publicKey))) {
  sigs.push(await send([
    t.systemCreateAccount(deployer.publicKey, mint.publicKey, rentMint, 82, t.TOKEN_PROGRAM), t.tokenInitializeMint2(mint.publicKey, cfg.decimals, deployer.publicKey),
    t.createAtaIdempotent(deployer.publicKey, deployer.publicKey, mint.publicKey), t.tokenMintTo(mint.publicKey, deployerAta, deployer.publicKey, seedTokens)
  ], [deployer, mint]));
  console.log('mint created', mint.publicKey);
}
if (!(await exists(poolMint.publicKey))) {
  sigs.push(await send([
    t.systemCreateAccount(deployer.publicKey, poolMint.publicKey, rentMint, 82, t.TOKEN_PROGRAM), t.tokenInitializeMint2(poolMint.publicKey, 9, authority),
    t.systemCreateAccount(deployer.publicKey, vaultSol.publicKey, rentAcct + Number(seedLamports), 165, t.TOKEN_PROGRAM), t.tokenInitializeAccount3(vaultSol.publicKey, t.NATIVE_MINT, authority),
    t.systemCreateAccount(deployer.publicKey, vaultTok.publicKey, rentAcct, 165, t.TOKEN_PROGRAM), t.tokenInitializeAccount3(vaultTok.publicKey, mint.publicKey, authority)
  ], [deployer, poolMint, vaultSol, vaultTok]));
  console.log('pool mint + vaults created');
  sigs.push(await send([
    t.tokenTransfer(deployerAta, vaultTok.publicKey, deployer.publicKey, seedTokens),
    t.systemCreateAccount(deployer.publicKey, fee.publicKey, rentAcct, 165, t.TOKEN_PROGRAM), t.tokenInitializeAccount3(fee.publicKey, poolMint.publicKey, PROGRAM_FEE_OWNER),
    t.systemCreateAccount(deployer.publicKey, dest.publicKey, rentAcct, 165, t.TOKEN_PROGRAM), t.tokenInitializeAccount3(dest.publicKey, poolMint.publicKey, deployer.publicKey)
  ], [deployer, fee, dest]));
}
if (!(await exists(swap.publicKey))) {
  sigs.push(await send([
    t.systemCreateAccount(deployer.publicKey, swap.publicKey, rentSwap, 324, t.TOKEN_SWAP_PROGRAM),
    t.tokenSwapInitialize({ swap: swap.publicKey, authority, bump, tokenA: vaultSol.publicKey, tokenB: vaultTok.publicKey, poolMint: poolMint.publicKey, feeAccount: fee.publicKey, destination: dest.publicKey, fees: FEES })
  ], [deployer, swap]));
  console.log('pool initialized', swap.publicKey);
}
const entry = {
  symbol: cfg.symbol, mainnetSymbol: cfg.mainnetSymbol, mainnetMint: cfg.mainnetMint, devnetMint: mint.publicKey, decimals: cfg.decimals,
  swap: swap.publicKey, authority, poolMint: poolMint.publicKey, vaultSol: vaultSol.publicKey, vaultToken: vaultTok.publicKey, feeAccount: fee.publicKey,
  feeNum: String(FEES[0] + FEES[2]), feeDen: String(FEES[1]), seeded: { lamports: seedLamports.toString(), tokens: seedTokens.toString(), solUsd: p.solUsd, tokenUsd: p.tokUsd, source: 'CoinGecko API simple/price at setup' }
};
const all = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { pools: [] };
all.pools = [...all.pools.filter(x => x.symbol !== entry.symbol), entry];
writeFileSync(OUT, JSON.stringify(all, null, 2) + '\n');
console.log(JSON.stringify(entry, null, 2));
console.log('setup signatures:', sigs.join(' '));
