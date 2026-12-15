// End-to-end run of the gated Devnet swap against a Gateprint deployment, signing with a Devnet-only keypair like a wallet would.
//
//   DEVNET_KEYPAIR=/path/outside/the/repo/agent.json BASE_URL=https://mint-sentinel.vercel.app node scripts/devnet-swap-e2e.mjs [JUP|BONK]
//
// 1) gate_swap SOL -> token (live CoinGecko + Jupiter route data)  2) refuse unless ALLOW  3) prepare, sign, submit the Devnet swap
// 4) wait for finalization and print the before/after balances of the Devnet mirror token.
import { readFileSync } from 'node:fs';
import * as t from '../src/solana-tx.mjs';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:4202').replace(/\/$/, '');
const MINTS = { JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' };
const symbol = (process.argv[2] || 'JUP').toUpperCase();
const agent = t.keypairFromSecret(Buffer.from(JSON.parse(readFileSync(process.env.DEVNET_KEYPAIR, 'utf8'))));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const post = async (path, body) => {
  const res = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const dev = async (method, params) => (await (await fetch('https://api.devnet.solana.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const tokenBalance = async (mint) => {
  const r = await dev('getTokenAccountsByOwner', [agent.publicKey, { mint }, { encoding: 'jsonParsed' }]);
  return r.value[0]?.account.data.parsed.info.tokenAmount.uiAmountString ?? '0';
};

log('agent wallet (Devnet only)', agent.publicKey);
const gate = await post('/v1/gate_swap', { mintIn: t.NATIVE_MINT, mintOut: MINTS[symbol], amount: '50000000', policy: process.env.POLICY || 'normal' });
log('gate_swap', symbol, '->', gate.body.decision?.toUpperCase(), '| reasons:', (gate.body.reasons ?? []).map(r => r.code).join(', ') || 'none', '| receipt', gate.body.id);
if (gate.body.decision !== 'allow') { log('REFUSE to execute: Gateprint did not allow this swap.'); process.exit(0); }
const venues = await (await fetch(BASE + '/v1/devnet/venues')).json();
const venue = venues.venues.find(v => v.mirrorOf === symbol);
log('Devnet venue', venue.symbol, 'pool', venue.pool, 'reserves', venue.reserveSolLamports, 'lamports /', venue.reserveToken, 'raw');
const before = await tokenBalance(venue.devnetMint);
const prep = await post('/v1/devnet/swap/prepare', { receiptToken: gate.body.receiptToken, payer: agent.publicKey });
if (prep.status !== 200) { log('prepare refused', prep.status, prep.body.error); process.exit(1); }
log('prepared:', prep.body.swap.pair, '| in', Number(prep.body.swap.amountInLamports) / 1e9, 'SOL | expected out', prep.body.swap.expectedOut, 'raw | min out', prep.body.swap.minimumOut);
const message = Buffer.from(prep.body.transaction, 'base64').subarray(65);
const signed = t.signTransaction(message, [agent]);
const sent = await post('/v1/devnet/swap/submit', { receiptToken: gate.body.receiptToken, payer: agent.publicKey, signedTransaction: signed.toString('base64'), minimumOut: prep.body.swap.minimumOut });
log('submit', sent.status, JSON.stringify({ ...sent.body, memo: undefined }));
if (!sent.body.signature || !sent.body.broadcast) process.exit(1);
for (let i = 0; i < 60; i++) {
  const { value } = await dev('getSignatureStatuses', [[sent.body.signature]]);
  if (value[0]?.err) { log('FAILED', JSON.stringify(value[0].err)); process.exit(1); }
  if (value[0]?.confirmationStatus === 'finalized') break;
  await new Promise(r => setTimeout(r, 1500));
}
log('finalized', sent.body.signature, sent.body.explorer);
log('Devnet', venue.symbol, 'balance before', before, 'after', await tokenBalance(venue.devnetMint));
