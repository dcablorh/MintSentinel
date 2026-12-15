import test from 'node:test';
import assert from 'node:assert/strict';
import { createDevnetSwap, quoteConstantProduct, MAX_DEVNET_INPUT_LAMPORTS } from '../src/devnet-swap.mjs';
import { createReceiptSigner } from '../src/receipt-token.mjs';
import { GateLockedError, SOLANA_DEVNET_RPC } from '../src/devnet.mjs';
import * as tx from '../src/solana-tx.mjs';
import { createClaimer, createRedis, createSharedRateLimiter } from '../src/shared-store.mjs';
import { createRateLimiter } from '../src/http.mjs';

const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const nowMs = Date.parse('2026-12-15T15:00:00Z');
const kp = () => tx.generateKeypair();
const [deployer, swapKey, mintKey, vaultSol, vaultTok, poolMint, fee] = Array.from({ length: 7 }, kp);
const authority = tx.findProgramAddress([tx.base58Decode(swapKey.publicKey)], tx.TOKEN_SWAP_PROGRAM).address;
const pool = {
  symbol: 'gJUP', mainnetSymbol: 'JUP', mainnetMint: JUP, devnetMint: mintKey.publicKey, decimals: 6, swap: swapKey.publicKey, authority,
  poolMint: poolMint.publicKey, vaultSol: vaultSol.publicKey, vaultToken: vaultTok.publicKey, feeAccount: fee.publicKey, feeNum: '30', feeDen: '10000'
};
const signer = createReceiptSigner('unit-test-secret-0123456789abcdef');
const issue = (over = {}) => signer.sign({ id: 'r-1', decision: 'allow', mode: 'live', tool: 'gate_swap', checkedAt: new Date(nowMs - 30_000).toISOString(),
  request: { mintIn: tx.NATIVE_MINT, mintOut: JUP, amount: '50000000' }, ...over });
const allowed = token => {
  const r = signer.verify(token);
  if (!r) throw new GateLockedError('Receipt signature is invalid.');
  if (r.decision !== 'allow') throw new GateLockedError('Execution gate locked: receipt decision is ' + r.decision.toUpperCase());
  return r;
};
function rpcMock(sent = []) {
  return async (url, opts) => {
    assert.equal(url, SOLANA_DEVNET_RPC);
    const { method, params } = JSON.parse(opts.body);
    const ok = result => Response.json({ jsonrpc: '2.0', id: 1, result });
    if (method === 'getTokenAccountBalance') return ok({ value: { amount: params[0] === vaultSol.publicKey ? '1000000000' : '1000000000000' } });
    if (method === 'getLatestBlockhash') return ok({ value: { blockhash: tx.base58Encode(Buffer.alloc(32, 9)), lastValidBlockHeight: 99 } });
    if (method === 'getBalance') return ok({ value: 2_000_000_000 });
    if (method === 'sendTransaction') { sent.push(params[0]); return ok('DevnetSwapSig1'); }
    if (method === 'getSignatureStatuses') return ok({ value: [{ confirmationStatus: 'confirmed', err: null }] });
    return Response.json({ jsonrpc: '2.0', id: 1, error: { message: 'unexpected ' + method } });
  };
}
const venue = (extra = {}) => createDevnetSwap({ fetcher: rpcMock(), allowed, pools: [pool], now: () => nowMs, ...extra });

test('Solana helpers: program addresses are off-curve and messages compile deterministically', () => {
  const a = kp();
  const { address, bump } = tx.findProgramAddress([tx.base58Decode(a.publicKey)], tx.TOKEN_SWAP_PROGRAM);
  assert.equal(tx.isOnCurve(tx.base58Decode(address)), false);
  assert.ok(bump <= 255);
  assert.equal(tx.isOnCurve(tx.base58Decode(a.publicKey)), true);
  assert.equal(tx.base58Encode(tx.base58Decode(address)), address);
  const ix = [tx.systemTransfer(a.publicKey, address, 5), tx.memoInstruction(a.publicKey, 'hi')];
  const bh = tx.base58Encode(Buffer.alloc(32, 1));
  assert.ok(tx.compileMessage({ feePayer: a.publicKey, blockhash: bh, instructions: ix }).equals(tx.compileMessage({ feePayer: a.publicKey, blockhash: bh, instructions: ix })));
});

test('Constant-product quote charges the fee on the input and never exceeds the reserve', () => {
  const q = quoteConstantProduct({ reserveIn: 1_000_000_000n, reserveOut: 1_000_000_000_000n, amountIn: 10_000_000n, feeNum: 30n, feeDen: 10_000n });
  assert.equal(q.fee, 30_000n);
  assert.ok(q.out > 9_800_000_000n && q.out < 10_000_000_000n);
});

test('Gated swap: only a fresh ALLOW gate_swap receipt for SOL into a mirrored token unlocks a transaction', async () => {
  const v = venue();
  const payer = kp();
  await assert.rejects(v.prepare({ receiptToken: issue({ decision: 'block' }), payer: payer.publicKey }), GateLockedError);
  await assert.rejects(v.prepare({ receiptToken: issue({ tool: 'check_token' }), payer: payer.publicKey }), /gate_swap/);
  await assert.rejects(v.prepare({ receiptToken: issue({ checkedAt: new Date(nowMs - 11 * 60_000).toISOString() }), payer: payer.publicKey }), /older than 10 minutes/);
  await assert.rejects(v.prepare({ receiptToken: issue({ request: { mintIn: JUP, mintOut: tx.NATIVE_MINT, amount: '5' } }), payer: payer.publicKey }), /SOL -> token/);
  await assert.rejects(v.prepare({ receiptToken: issue({ request: { mintIn: tx.NATIVE_MINT, mintOut: tx.MEMO_PROGRAM, amount: '5' } }), payer: payer.publicKey }), /No Devnet venue/);
  await assert.rejects(v.prepare({ receiptToken: 'ms1.forged.token', payer: payer.publicKey }), GateLockedError);
});

test('Gated swap: server rebuilds the exact transaction, caps the input, and refuses anything extra', async () => {
  const sent = [];
  const v = venue({ fetcher: rpcMock(sent) });
  const payer = kp();
  const receiptToken = issue();
  const prep = await v.prepare({ receiptToken, payer: payer.publicKey });
  assert.equal(prep.swap.amountInLamports, MAX_DEVNET_INPUT_LAMPORTS.toString());
  assert.equal(prep.swap.cappedForDevnet, true);
  assert.ok(BigInt(prep.swap.minimumOut) < BigInt(prep.swap.expectedOut));
  const message = Buffer.from(prep.transaction, 'base64').subarray(65);
  const signed = tx.signTransaction(message, [payer]);
  // A forged signature is refused before anything is broadcast.
  const forged = Buffer.concat([signed.subarray(0, 1), Buffer.alloc(64, 7), message]).toString('base64');
  await assert.rejects(v.submit({ receiptToken, payer: payer.publicKey, signedTransaction: forged }), /signature does not verify/);
  // A transaction with an extra instruction (here a second transfer) does not match what the receipt unlocks.
  const bh = tx.base58Encode(message.subarray(4 + message[3] * 32, 4 + message[3] * 32 + 32));
  const tampered = tx.signTransaction(tx.compileMessage({ feePayer: payer.publicKey, blockhash: bh, instructions: [tx.systemTransfer(payer.publicKey, kp().publicKey, 1)] }), [payer]);
  await assert.rejects(v.submit({ receiptToken, payer: payer.publicKey, signedTransaction: tampered.toString('base64') }), /does not match the swap/);
  assert.equal(sent.length, 0);
  const done = await v.submit({ receiptToken, payer: payer.publicKey, signedTransaction: signed.toString('base64'), minimumOut: prep.swap.minimumOut });
  assert.equal(done.broadcast, true);
  assert.equal(done.signature, 'DevnetSwapSig1');
  assert.equal(done.confirmationStatus, 'confirmed');
  assert.equal(sent.length, 1);
  // A different, blocked receipt cannot reuse the signed transaction.
  await assert.rejects(v.submit({ receiptToken: issue({ decision: 'block' }), payer: payer.publicKey, signedTransaction: signed.toString('base64') }), GateLockedError);
});

test('Gated swap: a receipt that already unlocked a swap is single-use when a shared store exists', async () => {
  const used = new Set();
  const v = venue({ claim: async id => (used.has(id) ? false : (used.add(id), true)) });
  const payer = kp();
  const receiptToken = issue();
  const prep = await v.prepare({ receiptToken, payer: payer.publicKey });
  const signed = tx.signTransaction(Buffer.from(prep.transaction, 'base64').subarray(65), [payer]).toString('base64');
  assert.equal((await v.submit({ receiptToken, payer: payer.publicKey, signedTransaction: signed })).broadcast, true);
  await assert.rejects(v.submit({ receiptToken, payer: payer.publicKey, signedTransaction: signed }), /already been used/);
});

function fakeUpstash() {
  const counts = new Map();
  const fetcher = async (url, opts) => {
    assert.match(url, /\/pipeline$/);
    assert.equal(opts.headers.authorization, 'Bearer test-token');
    const cmds = JSON.parse(opts.body);
    return Response.json(cmds.map(c => {
      if (c[0] === 'INCRBY') { counts.set(c[1], (counts.get(c[1]) ?? 0) + Number(c[2])); return { result: counts.get(c[1]) }; }
      if (c[0] === 'SET') { if (counts.has(c[1])) return { result: null }; counts.set(c[1], 1); return { result: 'OK' }; }
      return { result: 1 };
    }));
  };
  return { fetcher, counts };
}

test('Shared rate limit counts in the store, so two instances share one budget', async () => {
  const { fetcher } = fakeUpstash();
  const redis = createRedis({ url: 'https://example.upstash.io', token: 'test-token', fetcher });
  const mk = () => createSharedRateLimiter({ redis, local: createRateLimiter({ limit: 3 }), limit: 3, now: () => nowMs });
  const a = mk(), b = mk();
  assert.equal((await a('1.2.3.4', 1)).remaining, 2);
  assert.equal((await b('1.2.3.4', 1)).remaining, 1);
  assert.equal((await a('1.2.3.4', 1)).remaining, 0);
  const over = await b('1.2.3.4', 1);
  assert.equal(over.ok, false);
  assert.equal(over.scope, 'shared');
  assert.equal((await a('5.6.7.8', 1)).ok, true);
});

test('Shared rate limit degrades to the per-instance limit when the store is down, and claims fail open', async () => {
  const redis = createRedis({ url: 'https://example.upstash.io', token: 'test-token', fetcher: async () => { throw new Error('down'); } });
  const take = createSharedRateLimiter({ redis, local: createRateLimiter({ limit: 2 }), limit: 2, now: () => nowMs });
  assert.equal((await take('c', 1)).scope, 'instance');
  assert.equal((await take('c', 1)).ok, true);
  assert.equal((await take('c', 1)).ok, false);
  assert.equal(await createClaimer({ redis })('r-1'), true);
});

test('Claimer lets exactly one caller win a receipt', async () => {
  const { fetcher } = fakeUpstash();
  const claim = createClaimer({ redis: createRedis({ url: 'https://example.upstash.io', token: 'test-token', fetcher }) });
  assert.equal(await claim('r-9'), true);
  assert.equal(await claim('r-9'), false);
});
