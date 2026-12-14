import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { generateKeyPairSync, sign as edSign } from 'node:crypto';
import { createService } from '../src/service.mjs';
import { createLiveResearch, FIXTURE } from '../src/research.mjs';
import { createHttp } from '../src/http.mjs';
import { createJupiterQuoter, JUPITER_QUOTE_URL } from '../src/jupiter.mjs';
import { createReceiptSigner, resolveSigningSecret } from '../src/receipt-token.mjs';
import { createDevnet, base58Encode, base58Decode, SOLANA_DEVNET_RPC, MEMO_PROGRAM_ID } from '../src/devnet.mjs';
import { SOLANA_MAINNET_RPC } from '../src/solana-rpc.mjs';

const liquid = FIXTURE.liquid, risky = FIXTURE.risky, ref = FIXTURE.reference;
const at = Date.parse('2026-12-10T12:30:00Z');
const SECRET = 'test-receipt-secret-0123456789abcdef';

// Minimal live CoinGecko + Solana RPC mock: ref = $1, liquid = $10, both 6 decimals, healthy evidence.
function liveFetcher() {
  const holders = Array.from('23456789AB', (s, i) => ({ rank: i + 1, address: '1'.repeat(31) + s, percentage: i === 0 ? '11' : '1' }));
  return async (url, opts) => {
    if (url === SOLANA_MAINNET_RPC) {
      const { id } = JSON.parse(opts.body);
      return Response.json({ jsonrpc: '2.0', id, result: { context: { slot: 7 }, value: { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', executable: false,
        data: { program: 'spl-token', parsed: { type: 'mint', info: { isInitialized: true, decimals: 6, mintAuthority: null, freezeAuthority: null } } } } } });
    }
    const parts = new URL(url).pathname.split('/');
    const last = parts.at(-1);
    const target = ['info', 'top_holders', 'pools', 'trades'].includes(last) ? parts.at(-2) : last;
    const id = 'solana_' + target;
    if (last === 'trades') return Response.json({ data: [{ attributes: { block_timestamp: new Date(at).toISOString() } }] });
    const data = last === 'info' ? { id, attributes: { address: target, name: 'Mock', mint_authority: 'no', freeze_authority: 'no', decimals: 6 } }
      : last === 'top_holders' ? { id, attributes: { last_updated_at: new Date(at).toISOString(), holders } }
      : last === 'pools' ? [{ attributes: { reserve_in_usd: '350000', pool_created_at: '2026-12-01T00:00:00Z' }, relationships: { base_token: { data: { id } } } }]
      : { attributes: { token_prices: { [target]: target === ref ? '1' : '10' }, last_trade_timestamp: { [target]: String(at / 1000) } } };
    return Response.json({ data });
  };
}
const route = (outAmount, extra = {}) => async () => ({ outAmount, minOutAmount: null, slippageBps: 50, priceImpactPct: 0.05, routeLabels: ['Whirlpool'],
  citation: { provider: 'Jupiter Swap API', endpoint: JUPITER_QUOTE_URL + '?mock', retrievedAt: new Date(at).toISOString() }, ...extra });
const live = quoter => createService({ mode: 'live', research: createLiveResearch({ key: 'k', fetcher: liveFetcher(), now: () => at }), now: () => at, quoter, signingSecret: SECRET });
const swap = { mintIn: ref, mintOut: liquid, amount: '100000000' };

test('gate_swap independently values the output from CoinGecko and a Jupiter route instead of trusting the caller', async () => {
  const noQuote = await live(route('9990000')).call('gate_swap', { ...swap, policy: 'strict' });
  assert.equal(noQuote.decision, 'allow');
  assert.equal(noQuote.quoteAssessment.proposedBy, 'jupiter');
  assert.equal(noQuote.quoteAssessment.independentValuation.expectedOutRaw, '10000000');
  assert.equal(noQuote.quoteAssessment.independentValuation.provider, 'CoinGecko API');
  assert.equal(noQuote.quoteAssessment.routeCheck.available, true);
  assert.ok(Math.abs(noQuote.quoteAssessment.routeCheck.routeVsCoinGeckoPct + 0.1) < 1e-9);

  const honest = await live(route('9990000')).call('gate_swap', { ...swap, quote: { outAmount: '9970000' } });
  assert.equal(honest.decision, 'allow');
  assert.equal(honest.quoteAssessment.proposedBy, 'caller');

  const tampered = await live(route('9990000')).call('gate_swap', { ...swap, policy: 'normal', quote: { outAmount: '8000000' } });
  assert.equal(tampered.decision, 'block');
  for (const code of ['execution_gap', 'quote_deviation_severe', 'quote_route_mismatch']) assert.ok(tampered.reasons.some(r => r.code === code), code);

  const mild = { ...swap, quote: { outAmount: '9870000' } };
  assert.equal((await live(route('9990000')).call('gate_swap', { ...mild, policy: 'normal' })).decision, 'allow');
  const strict = await live(route('9990000')).call('gate_swap', { ...mild, policy: 'strict' });
  assert.equal(strict.decision, 'block');
  assert.ok(strict.reasons.some(r => r.code === 'quote_route_mismatch' && r.severity === 'block'));

  const impact = await live(route('9990000', { priceImpactPct: 3 })).call('gate_swap', { ...swap, policy: 'normal' });
  assert.equal(impact.decision, 'warn');
  assert.ok(impact.reasons.some(r => r.code === 'route_price_impact'));

  const noRoute = await live(async () => ({ error: 'http_503', citation: null })).call('gate_swap', { ...swap, quote: { outAmount: '9970000' } });
  assert.equal(noRoute.decision, 'warn');
  assert.equal(noRoute.quoteAssessment.routeCheck.available, false);
  assert.ok(noRoute.reasons.some(r => r.code === 'quote_unverified'));
  assert.equal((await live(async () => ({ error: 'x' })).call('gate_swap', swap)).decision, 'block');

  const md = (await live(route('9990000')).call('get_receipt', { token: tampered.receiptToken })).markdown;
  assert.match(md, /Independent quote verification/);
  assert.match(md, /CoinGecko valuation: input 100\.00000 USD; expected output 10000000 raw units/);
  assert.match(md, /Jupiter route quote: 9990000 raw out/);
});

test('Jupiter quoter validates the response shape and converts fractional price impact', async () => {
  const seen = [];
  const ok = createJupiterQuoter({ now: () => at, fetcher: async url => { seen.push(url); const q = new URL(url).searchParams;
    return Response.json({ inputMint: q.get('inputMint'), outputMint: q.get('outputMint'), inAmount: q.get('amount'), outAmount: '123', otherAmountThreshold: '122', priceImpactPct: '0.0025', contextSlot: 9, routePlan: [{ swapInfo: { label: 'Orca' } }] }); } });
  const r = await ok({ mintIn: ref, mintOut: liquid, amount: '1000' });
  assert.equal(r.outAmount, '123');
  assert.equal(r.priceImpactPct, 0.25);
  assert.deepEqual(r.routeLabels, ['Orca']);
  assert.equal(r.citation.slot, 9);
  assert.ok(seen[0].startsWith(JUPITER_QUOTE_URL + '?'));
  const wrong = createJupiterQuoter({ fetcher: async () => Response.json({ inputMint: ref, outputMint: liquid, inAmount: '999', outAmount: '5' }) });
  assert.equal((await wrong({ mintIn: ref, mintOut: liquid, amount: '1000' })).error, 'unexpected_quote_shape');
  const down = createJupiterQuoter({ fetcher: async () => new Response('', { status: 429 }) });
  assert.equal((await down({ mintIn: ref, mintOut: liquid, amount: '1000' })).error, 'http_429');
});

test('Receipts are stateless HMAC tokens that verify on a different instance and reject tampering', async () => {
  const a = createService({ signingSecret: SECRET }), b = createService({ signingSecret: SECRET }), other = createService({ signingSecret: 'another-secret-0123456789abcdefgh' });
  const r = await a.call('check_token', { mint: risky });
  assert.match(r.receiptToken, /^ms1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.equal(r.permalink, '/v1/receipts/' + r.receiptToken);
  const fresh = await b.call('get_receipt', { token: r.receiptToken });
  assert.equal(fresh.receipt.id, r.id);
  assert.equal(fresh.receipt.decision, 'block');
  assert.equal(fresh.verification.stateless, true);
  await assert.rejects(b.call('get_receipt', { id: r.id }), /signed receipt token/);
  await assert.rejects(other.call('get_receipt', { token: r.receiptToken }), /signature is invalid/);
  const [p, body, sig] = r.receiptToken.split('.');
  const forged = createReceiptSigner('attacker-secret-0123456789abcdef').sign({ ...r, decision: 'allow' });
  await assert.rejects(b.call('get_receipt', { token: p + '.' + forged.split('.')[1] + '.' + sig }), /signature is invalid/);
  await assert.rejects(b.call('get_receipt', { token: p + '.' + body + '.' + (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1) }), /signature is invalid/);
  const derived = resolveSigningSecret({ COINGECKO_API_KEY: 'cg-secret-key-value' });
  assert.equal(derived.source, 'derived');
  assert.ok(!derived.secret.toString('latin1').includes('cg-secret-key-value'));
  assert.equal(resolveSigningSecret({ RECEIPT_SIGNING_SECRET: 'x'.repeat(40) }).source, 'env');
});

async function serve(t, service, opts) {
  const server = createHttp(service, opts);
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}
const postJson = (u, data, headers = {}) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });

test('HTTP receipt permalinks survive a cold instance (no in-memory store needed)', async t => {
  const warm = await serve(t, createService({ signingSecret: SECRET }));
  const cold = await serve(t, createService({ signingSecret: SECRET }));
  const made = await (await postJson(warm + '/v1/check_token', { mint: liquid })).json();
  const res = await fetch(cold + made.permalink);
  assert.equal(res.status, 200);
  const got = await res.json();
  assert.equal(got.id, made.id);
  assert.equal(got.verification.valid, true);
  assert.match(await (await fetch(cold + made.permalink + '?format=md')).text(), /Decision: ALLOW/);
  assert.equal((await fetch(cold + '/v1/receipts/' + made.receiptToken.slice(0, -2) + 'zz')).status, 404);
  assert.equal((await fetch(cold + '/v1/receipts/' + made.id)).status, 404);
});

test('Hosted POST /mcp speaks JSON-RPC: initialize, tools/list, tools/call, batch, notifications and errors', async t => {
  const u = (await serve(t, createService({ signingSecret: SECRET }))) + '/mcp';
  const init = await (await postJson(u, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'mint-sentinel');
  const list = await (await postJson(u, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.deepEqual(list.result.tools.map(x => x.name), ['check_token', 'gate_swap', 'get_receipt']);
  const call = await postJson(u, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'check_token', arguments: { mint: risky } } }, { origin: 'https://agent.example' });
  assert.equal(call.status, 200);
  assert.equal(call.headers.get('access-control-allow-origin'), '*');
  const receipt = (await call.json()).result.structuredContent;
  assert.equal(receipt.decision, 'block');
  const again = await (await postJson(u, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_receipt', arguments: { token: receipt.receiptToken } } })).json();
  assert.equal(again.result.structuredContent.receipt.id, receipt.id);
  const batch = await (await postJson(u, [
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'gate_swap', arguments: { mintIn: ref, mintOut: liquid, amount: '100000000', quote: { outAmount: '9970000' } } } },
    { jsonrpc: '2.0', id: 6, method: 'nope' }
  ])).json();
  assert.equal(batch.length, 2);
  assert.equal(batch[0].result.structuredContent.decision, 'allow');
  assert.equal(batch[1].error.code, -32601);
  assert.equal((await postJson(u, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const bad = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error.code, -32700);
  const invalidArgs = await (await postJson(u, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'check_token', arguments: { mint: 'x' } } })).json();
  assert.equal(invalidArgs.result.isError, true);
  assert.equal((await fetch(u)).status, 405);
  assert.equal((await fetch(u, { method: 'OPTIONS' })).status, 204);
  // Non-MCP routes keep their same-origin rule.
  assert.equal((await postJson(u.replace('/mcp', '/v1/check_token'), { mint: risky }, { origin: 'https://agent.example' })).status, 403);
});

test('Devnet proof is strictly gated on ALLOW and verifies the wallet signature before broadcast', async t => {
  const service = createService({ signingSecret: SECRET });
  const sent = [];
  const blockhash = base58Encode(Buffer.alloc(32, 7));
  const fetcher = async (url, opts) => {
    assert.equal(url, SOLANA_DEVNET_RPC);
    const { method, params } = JSON.parse(opts.body);
    if (method === 'getLatestBlockhash') return Response.json({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: { blockhash, lastValidBlockHeight: 99 } } });
    if (method === 'getBalance') return Response.json({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value: 5000000 } });
    if (method === 'sendTransaction') { sent.push(params[0]); return Response.json({ jsonrpc: '2.0', id: 1, result: 'DevnetSig111' }); }
    return Response.json({ jsonrpc: '2.0', id: 1, error: { message: 'unexpected' } });
  };
  const base = await serve(t, service, { devnet: createDevnet({ fetcher, verifyReceipt: service.verifyReceipt }) });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const payer = base58Encode(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'));
  const blocked = await service.call('check_token', { mint: risky });
  const lockedRes = await postJson(base + '/v1/devnet/prepare', { receiptToken: blocked.receiptToken, payer });
  assert.equal(lockedRes.status, 403);
  assert.equal((await lockedRes.json()).locked, true);
  const warned = await service.call('check_token', { mint: risky, policy: 'normal' });
  assert.equal((await postJson(base + '/v1/devnet/prepare', { receiptToken: warned.receiptToken, payer })).status, 403);
  const allowed = await service.call('check_token', { mint: liquid });
  const prep = await (await postJson(base + '/v1/devnet/prepare', { receiptToken: allowed.receiptToken, payer })).json();
  assert.equal(prep.cluster, 'devnet');
  assert.match(prep.memo, new RegExp('receipt ' + allowed.id + ' decision=allow'));
  const message = Buffer.from(prep.message, 'base64');
  assert.ok(message.subarray(4, 36).equals(base58Decode(payer)));
  assert.ok(message.subarray(36, 68).equals(base58Decode(MEMO_PROGRAM_ID)));
  const signature = edSign(null, message, privateKey);
  const signedTx = Buffer.concat([Buffer.from([1]), signature, message]).toString('base64');
  const forgedTx = Buffer.concat([Buffer.from([1]), Buffer.alloc(64, 1), message]).toString('base64');
  assert.equal((await postJson(base + '/v1/devnet/submit', { receiptToken: allowed.receiptToken, payer, signedTransaction: forgedTx })).status, 400);
  assert.equal((await postJson(base + '/v1/devnet/submit', { receiptToken: blocked.receiptToken, payer, signedTransaction: signedTx })).status, 403);
  const ok = await (await postJson(base + '/v1/devnet/submit', { receiptToken: allowed.receiptToken, payer, signedTransaction: signedTx })).json();
  assert.equal(ok.broadcast, true);
  assert.equal(ok.signatureVerified, true);
  assert.match(ok.explorer, /cluster=devnet/);
  assert.equal(sent.length, 1);
  const msgSig = edSign(null, Buffer.from(prep.memo, 'utf8'), privateKey).toString('base64');
  const att = await (await postJson(base + '/v1/devnet/verify_message', { receiptToken: allowed.receiptToken, payer, signature: msgSig })).json();
  assert.equal(att.verified, true);
});

test('Public gate is rate limited per client on REST and MCP tool calls, with RateLimit headers', async t => {
  const base = await serve(t, createService({ signingSecret: SECRET }), { rateLimit: { limit: 3 } });
  for (let i = 0; i < 3; i++) assert.equal((await postJson(base + '/v1/check_token', { mint: liquid })).status, 200);
  const blocked = await postJson(base + '/v1/check_token', { mint: liquid });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
  const mcpBlocked = await postJson(base + '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_token', arguments: { mint: liquid } } });
  assert.equal(mcpBlocked.status, 429);
  // Discovery calls do not spend quota.
  assert.equal((await postJson(base + '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' })).status, 200);
});
