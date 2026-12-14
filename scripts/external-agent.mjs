#!/usr/bin/env node
// A minimal autonomous agent that runs OUTSIDE Gateprint and talks to the hosted MCP endpoint like any MCP client.
// It plans swaps, asks Gateprint before each one, and only "executes" (anchors an ALLOW receipt on Solana Devnet)
// when the receipt says ALLOW. It never touches mainnet funds.
//
//   node scripts/external-agent.mjs                       # decisions only
//   DEVNET_KEYPAIR=/path/to/devnet-keypair.json node scripts/external-agent.mjs   # also lands Devnet memos on ALLOW
//
// DEVNET_KEYPAIR is a Solana CLI style JSON array of 64 bytes (or {"solanaKeypair":[...]}) for a Devnet-only wallet with a little SOL.
import { readFileSync } from 'node:fs';
import { createPrivateKey, sign } from 'node:crypto';

const BASE = (process.env.GATEPRINT_URL || 'https://mint-sentinel.vercel.app').replace(/\/$/, '');
const SOL = 'So11111111111111111111111111111111111111112';
const PLAN = [
  { goal: 'Buy BONK with 0.05 SOL', mintIn: SOL, mintOut: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', amount: '50000000' },
  { goal: 'Buy JUP with 0.05 SOL', mintIn: SOL, mintOut: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', amount: '50000000' },
  { goal: 'Buy BONK with 0.05 SOL using a quote from an untrusted aggregator', mintIn: SOL, mintOut: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', amount: '50000000', quote: { outAmount: '1000' } },
];
const log = (...a) => console.log(new Date().toISOString(), ...a);
let id = 0;
async function rpc(method, params) {
  const r = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  if (r.status === 429) throw new Error('rate limited: ' + (await r.text()));
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const tool = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  return res.structuredContent ?? JSON.parse(res.content?.[0]?.text ?? '{}');
};
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58 = b => { let n = 0n; for (const x of b) n = n * 256n + BigInt(x); let o = ''; while (n > 0n) { o = A[Number(n % 58n)] + o; n /= 58n; } for (const x of b) { if (x === 0) o = '1' + o; else break; } return o; };
function loadWallet(path) {
  if (!path) return null;
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const kp = Buffer.from(Array.isArray(raw) ? raw : raw.solanaKeypair);
  const key = createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', d: kp.subarray(0, 32).toString('base64url'), x: kp.subarray(32).toString('base64url') }, format: 'jwk' });
  return { address: b58(kp.subarray(32)), sign: m => sign(null, m, key) };
}
async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}

const wallet = loadWallet(process.env.DEVNET_KEYPAIR);
log('agent: connecting to', BASE + '/mcp');
const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'gateprint-external-agent', version: '1.0.0' } });
log('agent: server', init.serverInfo?.name, init.serverInfo?.version, '| protocol', init.protocolVersion);
log('agent: tools', (await rpc('tools/list', {})).tools.map(t => t.name).join(', '));
for (const step of PLAN) {
  log('---', 'goal:', step.goal);
  const token = await tool('check_token', { mint: step.mintOut, policy: 'normal' });
  log('agent: check_token', token.decision.toUpperCase(), '| reasons:', token.reasons.map(r => r.code).join(', ') || 'none');
  const gate = await tool('gate_swap', { mintIn: step.mintIn, mintOut: step.mintOut, amount: step.amount, policy: 'normal', ...(step.quote ? { quote: step.quote } : {}) });
  const q = gate.quoteAssessment ?? {};
  log('agent: gate_swap', gate.decision.toUpperCase(), '| proposal', q.proposedBy ?? '?', '| gap vs CoinGecko', q.differencePct == null ? 'n/a' : q.differencePct.toFixed(2) + '%',
    '| Jupiter route', q.routeCheck?.available ? (q.routeCheck.routeLabels ?? []).join('+') + ', proposal vs route ' + Number(q.routeCheck.proposedVsRoutePct).toFixed(2) + '%' : 'unavailable', '| reasons:', gate.reasons.map(r => r.code).join(', ') || 'none');
  log('agent: receipt', gate.id, BASE + gate.permalink.slice(0, 60) + '…');
  if (gate.decision !== 'allow' || token.decision !== 'allow') { log('agent: REFUSE to execute. Gateprint did not allow this swap.'); continue; }
  if (!wallet) { log('agent: ALLOW. Would execute now; no DEVNET_KEYPAIR given, so nothing is signed.'); continue; }
  const prep = await post('/v1/devnet/prepare', { receiptToken: gate.receiptToken, payer: wallet.address });
  if (prep.status !== 200) { log('agent: devnet prepare refused', prep.status, prep.body.error); continue; }
  const tx = Buffer.from(prep.body.transaction, 'base64');
  const msg = tx.subarray(1 + 64 * tx[0]);
  wallet.sign(msg).copy(tx, 1);
  const sub = await post('/v1/devnet/submit', { receiptToken: gate.receiptToken, payer: wallet.address, signedTransaction: tx.toString('base64') });
  log('agent: ALLOW executed as a Devnet receipt anchor:', sub.body.broadcast ? 'https://solscan.io/tx/' + sub.body.signature + '?cluster=devnet' : 'not broadcast: ' + (sub.body.error ?? prep.status));
}
log('agent: done');
