import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createService } from '../src/service.mjs';
import { createLiveResearch, FIXTURE, LIVE_ALLOWLIST, resolveCoinGeckoBaseUrl, DEFAULT_COINGECKO_BASE_URL } from '../src/research.mjs';
import { createHttp } from '../src/http.mjs';
import { isMint } from '../src/model.mjs';
import { createMintReader, SOLANA_MAINNET_RPC } from '../src/solana-rpc.mjs';

const liquid = FIXTURE.liquid, risky = FIXTURE.risky, ref = FIXTURE.reference;
const baseQuote = { mintIn: ref, mintOut: liquid, amount: '100000000', quote: { outAmount: '9970000' } };
const at = Date.parse('2026-12-10T12:30:00Z');

test('Validates decoded 32-byte Solana keys, not merely base58 range', () => {
  for (const k of Object.values(FIXTURE)) assert.equal(isMint(k), true);
  assert.equal(isMint('2'.repeat(32)), false);
  assert.equal(isMint('z'.repeat(44)), false);
  assert.equal(isMint('0'.repeat(32)), false);
});
test('Strict fixtures block risk; normal warns; the liquid fixture allows without execution', async () => {
  const g = createService();
  const blocked = await g.call('check_token', { mint: risky });
  assert.equal(blocked.decision, 'block');
  assert.ok(blocked.reasons.find(x => x.code === 'mint_authority'));
  assert.ok(blocked.reasons.find(x => x.code === 'thin_pool'));
  assert.equal((await g.call('check_token', { mint: risky, policy: 'normal' })).decision, 'warn');
  const passed = await g.call('check_token', { mint: liquid });
  assert.equal(passed.decision, 'allow');
  assert.equal(passed.executionAuthorized, false);
  assert.equal(passed.mode, 'fixture');
  const receipt = await g.call('get_receipt', { id: blocked.id });
  assert.match(receipt.markdown, /Synthetic fixture/);
  assert.match(receipt.markdown, /fixture:.*mintAuthority/);
  assert.match(receipt.markdown, /Retrieved UTC/);
  assert.doesNotMatch(receipt.markdown, /Data by CoinGecko API \(where available\)/);
});
test('Quote uses normalized amounts from both mints and requires complete evidence', async () => {
  const g = createService();
  const checked = await g.call('gate_swap', baseQuote);
  assert.equal(checked.decision, 'allow');
  assert.equal(checked.quoteAssessment.inputUsd, 100);
  assert.equal(checked.quoteAssessment.outputUsd, 99.7);
  assert.equal(checked.quoteAssessment.evidence.length, 4);
  for (const o of ['9800000', '10200000']) {
    const wider = await g.call('gate_swap', { ...baseQuote, quote: { outAmount: o } });
    assert.equal(wider.decision, 'block');
    assert.ok(wider.reasons.some(x => x.code === 'execution_gap'));
  }
  assert.equal((await g.call('gate_swap', { ...baseQuote, quote: undefined })).decision, 'block');
  assert.equal((await g.call('gate_swap', { ...baseQuote, mintOut: risky })).decision, 'block');
  assert.equal((await g.call('check_token', { mint: '11111111111111111111111111111115', policy: 'normal' })).decision, 'block');
  await assert.rejects(g.call('gate_swap', { ...baseQuote, amount: '18446744073709551616' }), /u64/);
  await assert.rejects(g.call('check_token', { mint: liquid, thresholds: { unauthorizedField: 1 } }), /threshold/);
  await assert.rejects(g.call('check_token', { mint: liquid, policy: 'constructor' }), /strict or normal/);
});
test('Strict preset cannot be selected through a non-string policy value', async () => {
  const g = createService();
  for (const policy of [['strict'], ['normal'], {}, null, false, 0]) {
    await assert.rejects(g.call('check_token', { mint: risky, policy }), /strict or normal/);
  }
  assert.equal((await g.call('check_token', {mint:risky,policy:'strict'})).decision,'block');
});
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const token2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const contextSlot = 345678901;
function finalizedReply(id, options = {}) {
  return {
    jsonrpc:'2.0', id, result: {
      context:{slot:contextSlot}, value:{ owner:options.owner ?? tokenProgram, executable:false,
        data:{program:options.program ?? 'spl-token',parsed:{type:options.type ?? 'mint',info:{
          isInitialized:true, decimals:6, mintAuthority:null, freezeAuthority:null, ...options.info
        }}}
      }
    }
  };
}
const tenHolderRows = Array.from('23456789AB', (suffix, i) => ({
  rank: i + 1, address: '1'.repeat(31) + suffix, percentage: i === 0 ? '11' : '1'
}));
function marketMock({ holderTime = new Date(at).toISOString(), priceTime = String(at / 1000),
                      holderRows = tenHolderRows, omit = null, rpcOptions, infoOptions,
                      priceAttributes, tradeTime } = {}) {
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push({ url, opts });
    if (url === SOLANA_MAINNET_RPC) {
      if (omit === 'rpc') return new Response('', {status:429});
      return Response.json(finalizedReply(JSON.parse(opts.body).id, rpcOptions));
    }
    const u = new URL(url);
    const parts = u.pathname.split('/');
    const last = parts.at(-1);
    const target = ['info','top_holders','pools','trades'].includes(last) ? parts.at(-2) : last;
    const id = 'solana_' + target;
    if (last === omit) return new Response('', { status:429 });
    const rows = [
      { attributes:{ reserve_in_usd:'9999999',pool_created_at:'2026-12-01T00:00:00Z' }, relationships:{ base_token:{ data:{id:'unrelated'} } } },
      { attributes:{ reserve_in_usd:'350000',pool_created_at:'2026-12-01T00:00:00Z' }, relationships:{ base_token:{data:{id}} } }
    ];
    if (last === 'trades') {
      const iso = tradeTime === null ? null
        : typeof tradeTime === 'string' ? tradeTime
        : new Date(at).toISOString();
      return Response.json({ data: iso ? [{ attributes:{ block_timestamp: iso } }] : [] });
    }
    const data = last === 'info' ? { id, attributes:{ address: target, name:'Mock Liquid', mint_authority:'no',freeze_authority:'no',decimals:6,...infoOptions } }
      : last === 'top_holders' ? { id, attributes:{ last_updated_at:holderTime,holders:holderRows } }
      : last === 'pools' ? rows : { attributes: priceAttributes ?? {
          token_prices:{ [target]:target === ref ? '1' : '10' },
          last_trade_timestamp:{ [target]:priceTime }
        } };
    return Response.json({data});
  };
  return {fetcher,calls};
}
test('Live adapter corroborates four CoinGecko responses with finalized Solana RPC without exposing key', async () => {
  const { fetcher, calls } = marketMock();
  const research = createLiveResearch({ key:'placeholder-test-key', fetcher, now:() => at });
  const g = createService({ mode:'live', research, now:() => at });
  const [x,y] = await Promise.all([g.call('check_token', {mint:liquid}),g.call('check_token', {mint:liquid})]);
  assert.equal(x.decision, 'allow');
  assert.equal(y.decision, 'allow');
  assert.equal(calls.length, 6);
  assert.equal(x.snapshots[0].metrics.liquidityUsd.value, 350000);
  assert.equal(x.snapshots[0].metrics.top10Pct.citation.dataAsOf, new Date(at).toISOString());
  assert.equal(x.snapshots[0].metrics.priceUsd.citation.dataAsOf, new Date(at).toISOString());
  const rpc = calls.find(x => x.url === SOLANA_MAINNET_RPC);
  const rpcBody = JSON.parse(rpc.opts.body);
  assert.equal(rpcBody.method, 'getAccountInfo');
  assert.deepEqual(rpcBody.params, [liquid, { encoding: 'jsonParsed', commitment: 'finalized' }]);
  assert.equal(rpc.opts.headers['x-cg-pro-api-key'], undefined);
  assert.ok(calls.filter(x => x !== rpc).every(x => x.opts.headers['x-cg-pro-api-key'] === 'placeholder-test-key' && x.opts.redirect === 'error'));
  const authority = x.snapshots[0].metrics.mintAuthority;
  assert.equal(authority.value, false);
  assert.equal(authority.citation.slot, contextSlot);
  assert.equal(authority.citation.provider, 'Solana RPC');
  assert.equal(authority.citation.retrievedAt, new Date(at).toISOString());
  assert.equal(authority.corroboration.state, 'agrees');
  assert.equal(authority.corroboration.citation.provider, 'CoinGecko API');
  const receipt = await g.call('get_receipt', {id:x.id});
  assert.ok(receipt.markdown.includes('Data by CoinGecko API'));
  assert.ok(receipt.markdown.includes('345678901 | getAccountInfo / finalized'));
  assert.ok(receipt.markdown.includes('cross-check: agrees'));
  assert.ok(!JSON.stringify(receipt).includes('placeholder-test-key'));
});
test('Finalized mint lookup accepts only allowlisted public RPCs and distinguishes absence from missing proof', async () => {
  for (const bad of ['http://api.mainnet.solana.com', 'https://api.devnet.solana.com', 'https://api.mainnet.solana.com/v1', 'https://api.mainnet.solana.com?key=test', 'https://api.mainnet.solana.com.example.org']) {
    assert.throws(() => createMintReader({endpoint:bad}), /allowlisted official Solana mainnet RPC/);
  }
  let count = 0;
  const valid = createMintReader({now:()=>at,fetcher:async (url, opts) => {
    count++;
    assert.equal(url,SOLANA_MAINNET_RPC);
    assert.equal(opts.redirect,'error');
    return Response.json(finalizedReply(JSON.parse(opts.body).id,{owner:token2022,program:'spl-token-2022',info:{mintAuthority:ref}}));
  }});
  assert.equal((await valid('somewhere.invalid')).error, 'invalid_mint');
  assert.equal(count,0);
  const mint = await valid(liquid);
  assert.deepEqual(mint.values, {mintAuthority:true,freezeAuthority:false,decimals:6});
  assert.equal(mint.citation.program,'spl-token-2022');
  const wrong = createMintReader({now:()=>at,fetcher:async (_, opts) => Response.json(finalizedReply(JSON.parse(opts.body).id,{type:'account'}))});
  assert.equal((await wrong(liquid)).error,'not_a_supported_mint_account');
  const withheld = createMintReader({now:()=>at,fetcher:async (_, opts) => Response.json(finalizedReply(JSON.parse(opts.body).id,{info:{freezeAuthority:undefined}}))});
  assert.equal((await withheld(liquid)).error,'unverifiable_mint_fields');
});
test('Missing, invalid or conflicting Solana/CoinGecko mint evidence blocks even under normal policy', async () => {
  const run = async opts => {
    const {fetcher}=marketMock(opts);
    const research = createLiveResearch({key:'test',fetcher,now:()=>at});
    return createService({mode:'live',research,now:()=>at}).call('check_token',{mint:liquid,policy:'normal'});
  };
  const noRpc = await run({omit:'rpc'});
  assert.equal(noRpc.decision,'block');
  assert.equal(noRpc.snapshots[0].metrics.mintAuthority.value,null);
  assert.ok(noRpc.reasons.some(x => x.code === 'solana_evidence_unavailable'));
  const noCG = await run({omit:'info'});
  assert.equal(noCG.decision,'block');
  assert.equal(noCG.snapshots[0].metrics.mintAuthority.value,false);
  assert.ok(noCG.reasons.some(x => x.code === 'coingecko_mint_evidence_missing'));
  const conflict = await run({rpcOptions:{info:{freezeAuthority:ref}}});
  assert.equal(conflict.decision,'block');
  assert.equal(conflict.snapshots[0].metrics.freezeAuthority.corroboration.state,'conflict');
  assert.ok(conflict.reasons.some(x => x.code === 'mint_evidence_conflict'));
});
async function withMockLive(options = {}) {
  const {fetcher} = marketMock(options);
  const research = createLiveResearch({key:'test',fetcher,now:()=>at});
  return createService({mode:'live',research,now:()=>at});
}
test('CoinGecko no remains explicit false; non-literal or missing authority never corroborates', async () => {
  const ready = await withMockLive();
  const input = {mint:liquid,policy:'strict'};
  const good = await ready.call('check_token',input);
  assert.equal(good.decision,'allow');
  assert.equal(good.snapshots[0].metrics.freezeAuthority.corroboration.value,false);
  for (const unknown of ['unknown', '', null, false, undefined]) {
    const service = await withMockLive({infoOptions:{freeze_authority:unknown}});
    const checked = await service.call('check_token',input);
    assert.equal(checked.decision,'block');
    assert.equal(checked.snapshots[0].metrics.freezeAuthority.corroboration.value,null);
    assert.ok(checked.reasons.some(r => r.code === 'coingecko_mint_evidence_missing'));
  }
});
test('Stale, absent, future or malformed last-trade stamps block and do not price a swap', async () => {
  for (const priceTime of [(at / 1000) - 601, null, (at / 1000) + 61, 'date unknown', at]) {
    // Disable trades fallback so this case asserts token_price stamp handling alone.
    const live = await withMockLive({priceTime, tradeTime: null});
    const checked = await live.call('gate_swap',{...baseQuote,policy:'normal'});
    assert.equal(checked.decision,'block');
    assert.equal(checked.quoteAssessment,null);
    assert.ok(checked.reasons.some(r => r.code === 'stale_price'));
  }
  const current = await withMockLive({priceTime:String((at / 1000) - 600), tradeTime: null});
  const checked = await current.call('gate_swap',baseQuote);
  assert.equal(checked.decision,'warn');
  assert.equal(checked.quoteAssessment.outputUsd,99.7);
  assert.ok(checked.reasons.some(r => r.code === 'quote_unverified'));
  const conflict = await withMockLive({rpcOptions:{info:{decimals:7}}});
  const blocked = await conflict.call('gate_swap',baseQuote);
  assert.equal(blocked.quoteAssessment,null);
  assert.ok(blocked.reasons.some(r => r.code === 'mint_evidence_conflict'));
});
test('Missing token_price last_trade_timestamp falls back to CoinGecko trades block_timestamp', async () => {
  const live = await withMockLive({
    priceAttributes: { token_prices: { [liquid]: '10', [ref]: '1' } },
    tradeTime: new Date(at).toISOString()
  });
  const checked = await live.call('check_token', { mint: liquid, policy: 'normal' });
  assert.equal(checked.decision, 'allow');
  assert.equal(checked.snapshots[0].metrics.priceUsd.citation.dataAsOf, new Date(at).toISOString());
  assert.match(checked.snapshots[0].metrics.priceUsd.citation.endpoint, /\/trades$/);
});
test('A short holder list requires a fresh matching total, not just a low sum', async () => {
  const holderRows = tenHolderRows.slice(0,2);
  for (const holders of [undefined,{count:40,last_updated:new Date(at).toISOString()},
    {count:2,last_updated:new Date(at - 2*3600000).toISOString()}]) {
    const gate=await withMockLive({holderRows,infoOptions:{holders}});
    const checked=await gate.call('check_token',{mint:liquid,policy:'normal'});
    assert.equal(checked.decision,'block');
    assert.equal(checked.snapshots[0].metrics.top10Pct.value,null);
    assert.ok(checked.reasons.some(r=>r.code==='holder_coverage_incomplete'));
  }
  const gate=await withMockLive({holderRows,infoOptions:{holders:{count:2,last_updated:new Date(at).toISOString()}}});
  const checked=await gate.call('check_token',{mint:liquid});
  assert.equal(checked.decision,'allow');
  assert.equal(checked.snapshots[0].metrics.top10Pct.value,12);
});
test('Credential, stale-holder and upstream failures block, without a fixture fallback', async () => {
  const no = createService({ mode:'live', key:'' });
  assert.equal((await no.call('check_token', { mint:liquid })).decision, 'block');
  const stale = marketMock({ holderTime:'2026-12-08T00:00:00Z' });
  const g = createService({ mode:'live', research:createLiveResearch({key:'test',fetcher:stale.fetcher,now:() => at}), now:() => at });
  assert.ok((await g.call('check_token', {mint:liquid})).reasons.some(x => x.code === 'stale_holders'));
  const partial = marketMock({ omit:'top_holders' });
  const blocked = createService({ mode:'live', research:createLiveResearch({key:'test',fetcher:partial.fetcher,now:() => at}), now:() => at });
  const status = await blocked.call('check_token',{mint:liquid,policy:'normal'});
  assert.equal(status.mode,'live');
  assert.equal(status.decision,'block');
  assert.equal(status.snapshots[0].metrics.top10Pct.value,null);
});
test('HTTP console configuration, real API, saved receipt, invalid input, no execution route', async t => {
  const server = createHttp(createService());
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const u = 'http://127.0.0.1:' + server.address().port;
  const req = (path, data) => fetch(u + path, { method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify(data) });
  assert.match(await (await fetch(u)).text(), /<title>Gateprint · Solana Policy Check<\/title>/u);
  for (const file of ['mark.svg','wordmark.svg','favicon.svg','field.webp','field-mobile.webp']) {
    const asset = await fetch(new URL('/brand/' + file, u));
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('content-type'), file.endsWith('.svg') ? 'image/svg+xml' : 'image/webp');
  }
  assert.equal((await (await fetch(u + '/v1/config')).json()).mode,'fixture');
  assert.match(await (await fetch(u + '/app.js')).text(), /from '.\/adapter\.js'/);
  assert.match(await (await fetch(u + '/adapter.js')).text(), /export async function check/);
  const unavailable = await (await req('/v1/gate_swap', {...baseQuote, mintOut:FIXTURE.unavailable,policy:'normal'})).json();
  assert.equal(unavailable.decision,'block');
  assert.equal(unavailable.quoteAssessment,null);
  const response = await req('/v1/check_token',{mint:risky});
  assert.equal(response.status,200);
  const result = await response.json();
  assert.equal(result.decision,'block');
  assert.match(await (await fetch(u + '/v1/receipts/' + result.id + '?format=md')).text(), /BLOCK/);
  assert.equal((await req('/v1/check_token',{mint:'bad'})).status,400);
  assert.equal((await req('/v1/check_token',{mint:risky,policy:['strict']})).status,400);
  assert.equal((await req('/v1/submit',{})).status,404);
  const swap = await (await req('/v1/gate_swap',baseQuote)).json();
  assert.equal(swap.decision,'allow');
  assert.equal(swap.executionAuthorized,false);
});
test('HTTP returns a live-mode block and cited stale timestamp, not a priced receipt', async t => {
  const expected = at - 11*60_000;
  const server = createHttp(await withMockLive({priceTime:String(expected/1000)}));
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/v1/gate_swap',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(baseQuote)
  });
  assert.equal(response.status,200);
  const blocked=await response.json();
  assert.equal(blocked.mode,'live');
  assert.equal(blocked.decision,'block');
  assert.equal(blocked.quoteAssessment,null);
  assert.equal(blocked.snapshots[0].metrics.priceUsd.citation.dataAsOf,new Date(expected).toISOString());
});
test('Stdio MCP initializes, lists tools and returns a tool decision', () => {
  const reqs = [
    {jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}},
    {jsonrpc:'2.0',method:'notifications/initialized'},
    {jsonrpc:'2.0',id:2,method:'tools/list'},
    {jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'check_token',arguments:{mint:risky}}},
    {jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'gate_swap',arguments:baseQuote}},
    {jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'check_token',arguments:{mint:'invalid'}}},
    {jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'check_token',arguments:{mint:risky,policy:['strict']}}}
  ];
  const p = spawnSync(process.execPath,['src/mcp.mjs'],{ cwd:new URL('../',import.meta.url), encoding:'utf8',
    input:reqs.map(x => JSON.stringify(x)).join('\n') + '\n',env:{...process.env,GATE_MODE:'fixture'},timeout:5000 });
  assert.equal(p.status,0,p.stderr);
  const msgs = p.stdout.trim().split('\n').map(JSON.parse);
  assert.equal(msgs.length,6);
  assert.equal(msgs[0].result.protocolVersion,'2025-11-25');
  assert.deepEqual(msgs[1].result.tools.map(x => x.name),['check_token','gate_swap','get_receipt']);
  assert.equal(msgs[2].result.structuredContent.decision,'block');
  assert.equal(msgs[3].result.structuredContent.decision,'allow');
  assert.equal(msgs[4].result.isError,true);
  assert.equal(msgs[5].result.isError,true);
});
test('Live MCP without a configured key blocks without using synthetic data', () => {
  const calls = [
    {jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}},
    {jsonrpc:'2.0',method:'notifications/initialized'},
    {jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'check_token',arguments:{mint:liquid,policy:'normal'}}}
  ];
  const p=spawnSync(process.execPath,['src/mcp.mjs'],{cwd:new URL('../',import.meta.url),encoding:'utf8',
    input:calls.map(JSON.stringify).join('\n')+'\n',env:{...process.env,GATE_MODE:'live',COINGECKO_API_KEY:''},timeout:5000});
  assert.equal(p.status,0,p.stderr);
  const [,result]=p.stdout.trim().split('\n').map(JSON.parse);
  const receipt=result.result.structuredContent;
  assert.equal(receipt.mode,'live');
  assert.equal(receipt.decision,'block');
  assert.equal(receipt.executionAuthorized,false);
  assert.deepEqual(receipt.snapshots[0].metrics,{});
  assert.match(receipt.reasons[0].message,/credentials are not configured/);
});
test('CoinGecko base URL is allowlisted; live allowlist mints decode as Solana keys', () => {
  assert.equal(resolveCoinGeckoBaseUrl(), DEFAULT_COINGECKO_BASE_URL);
  assert.equal(resolveCoinGeckoBaseUrl('https://api.coingecko.com/api/v3/'), 'https://api.coingecko.com/api/v3');
  assert.throws(() => resolveCoinGeckoBaseUrl('https://evil.example/api/v3'), /allowlisted/);
  assert.ok(LIVE_ALLOWLIST.length >= 3);
  for (const row of LIVE_ALLOWLIST) assert.equal(isMint(row.mint), true);
});
test('Rejected CoinGecko credentials fail closed without fixture fallback', async () => {
  const rpcAware = async (url, opts) => {
    if (url === SOLANA_MAINNET_RPC) {
      return Response.json(finalizedReply(JSON.parse(opts.body).id));
    }
    return new Response('', { status: 401 });
  };
  const research = createLiveResearch({ key: 'bad-key', fetcher: rpcAware, now: () => at });
  const blocked = await createService({ mode: 'live', research, now: () => at })
    .call('check_token', { mint: liquid, policy: 'normal' });
  assert.equal(blocked.decision, 'block');
  assert.match(blocked.reasons[0].message, /rejected the API credentials/);
  assert.deepEqual(blocked.snapshots[0].metrics, {});
});
test('smoke:live without a key exits 0 and records fail-closed block coverage only', () => {
  const p = spawnSync(process.execPath, ['scripts/smoke-live.mjs'], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 15_000,
    env: {
      ...process.env,
      COINGECKO_API_KEY: '',
      GATE_MODE: 'live',
      SMOKE_LIVE_OUT: fileURLToPath(new URL('../artifacts/live-smoke-test', import.meta.url))
    }
  });
  assert.equal(p.status, 0, p.stderr + p.stdout);
  const summary = JSON.parse(p.stdout);
  assert.equal(summary.hasCoinGeckoKey, false);
  assert.equal(summary.verdictCoverage.block, 'no-key-fail-closed');
  assert.equal(summary.verdictCoverage.allow, null);
  assert.equal(summary.verdictCoverage.warn, null);
});
