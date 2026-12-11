import { isMint, metric, source, sourceIsFresh, SOURCE_MAX_AGE_MS } from './model.mjs';
import { createMintReader } from './solana-rpc.mjs';

const ROOT = 'https://pro-api.coingecko.com/api/v3';
export const FIXTURE = Object.freeze({
  liquid: '11111111111111111111111111111112',
  risky: '11111111111111111111111111111113',
  reference: '11111111111111111111111111111114',
  unavailable: '11111111111111111111111111111116'
});
const fixedAt = '2026-12-10T00:00:00.000Z';
const rows = {
  [FIXTURE.liquid]: ['Liquid example', false, false, 785000, 19, 830, 10, 6],
  [FIXTURE.risky]: ['Risky example', true, true, 18400, 81, 8, 0.25, 6],
  [FIXTURE.reference]: ['Reference example', false, false, 2200000, 18, 1800, 1, 6],
  [FIXTURE.unavailable]: ['Incomplete evidence example', false, null, 785000, 19, 830, null, 6]
};
const missing = (mint, origin, error) => ({ mint, origin, error, metrics: {} });
export async function fixture(mint) {
  const row = rows[mint];
  if (!row) return missing(mint, 'fixture', 'No data for this mint in the synthetic demo. Live mode was not queried.');
  const [name, mintAuth, freeze, liquidity, concentration, hours, price, decimals] = row;
  const m = (field, n) => metric(n, source('Synthetic fixture', 'fixture:' + mint + '/' + field, fixedAt));
  return {
    origin: 'fixture', mint, name,
    metrics: {
      mintAuthority: m('mintAuthority', mintAuth), freezeAuthority: m('freezeAuthority', freeze),
      liquidityUsd: m('liquidityUsd', liquidity), top10Pct: m('top10Pct', concentration),
      poolHours: m('poolHours', hours), priceUsd: m('priceUsd', price), decimals: m('decimals', decimals)
    }
  };
}
const asNumber = (v, min, max) => {
  const n = typeof v === 'number' ? v :
    typeof v === 'string' && /^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
// CoinGecko returns literal status strings; nonempty strings are not booleans.
const authority = v => v === 'yes' ? true : v === 'no' ? false : null;
const stamp = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
const tradeStamp = v => {
  // CoinGecko's last_trade_timestamp is Unix seconds, unlike holder timestamps.
  const seconds = typeof v === 'number' ? v : typeof v === 'string' && /^[0-9]{1,12}$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 253402300799
    ? new Date(seconds * 1000).toISOString() : null;
};
export function createLiveResearch({ key, fetcher = fetch, now = Date.now, rpcUrl } = {}) {
  const readMint = createMintReader({ endpoint: rpcUrl, fetcher, now });
  const cache = new Map();
  const inflight = new Map();
  let quotaUntil = 0;
  async function fetchPart(path) {
    const endpoint = ROOT + path;
    try {
      const result = await fetcher(endpoint, {
        redirect: 'error',
        headers: { 'x-cg-pro-api-key': key, accept: 'application/json' },
        signal: AbortSignal.timeout(5000)
      });
      if (!result.ok) {
        if (result.status === 429) quotaUntil = Math.max(quotaUntil, now() + 30_000);
        return { citation: source('CoinGecko API', endpoint, new Date(now()).toISOString()), error: result.status };
      }
      const body = await result.json();
      return { data: body?.data, citation: source('CoinGecko API', endpoint, new Date(now()).toISOString()) };
    } catch {
      return { citation: source('CoinGecko API', endpoint, new Date(now()).toISOString()), error: 'network' };
    }
  }
  function research(mint) {
    if (!isMint(mint)) return Promise.resolve(missing(mint, 'live', 'Invalid Solana mint.'));
    if (!key) return Promise.resolve(missing(mint, 'live', 'CoinGecko server credentials are not configured.'));
    const cached = cache.get(mint);
    if (cached && cached.expires > now()) return Promise.resolve(cached.data);
    if (inflight.has(mint)) return inflight.get(mint);
    if (quotaUntil > now()) return Promise.resolve(missing(mint, 'live', 'CoinGecko rate limit is active; try later.'));
    if (inflight.size >= 8) return Promise.resolve(missing(mint, 'live', 'Research capacity reached; try later.'));
    const task = load(mint).then(data => {
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(mint, { expires: now() + (data.error || data.missingParts.length ? 3000 : 30_000), data });
      return data;
    }).finally(() => inflight.delete(mint));
    inflight.set(mint, task);
    return task;
  }
  async function load(mint) {
    const at = now();
    const token = '/onchain/networks/solana/tokens/' + mint;
    const [info, holders, pools, price, mintProof] = await Promise.all([
      fetchPart(token + '/info'), fetchPart(token + '/top_holders?holders=10'),
      fetchPart(token + '/pools'), fetchPart('/onchain/simple/networks/solana/token_price/' + mint), readMint(mint)
    ]);
    const expectedId = 'solana_' + mint;
    const infoAttrs = info.data?.id === expectedId && info.data.attributes?.address === mint ? info.data.attributes : null;
    const holdersAttrs = holders.data?.id === expectedId ? holders.data.attributes : null;
    const holderRows = holdersAttrs?.holders;
    const holderStamp = stamp(holdersAttrs?.last_updated_at);
    const countStamp = stamp(infoAttrs?.holders?.last_updated);
    const count = infoAttrs?.holders?.count;
    const hasTotal = Number.isSafeInteger(count) && count > 0 && sourceIsFresh(countStamp, at, SOURCE_MAX_AGE_MS.top10Pct)
      && sourceIsFresh(holderStamp, at, SOURCE_MAX_AGE_MS.top10Pct)
      && Math.abs(Date.parse(countStamp) - Date.parse(holderStamp)) <= 60 * 60 * 1000;
    const holderCoverageIncomplete = Array.isArray(holderRows)
      && holderRows.length < 10 && (!hasTotal || holderRows.length !== count);
    let concentration = null;
    if (Array.isArray(holderRows) && holderRows.length > 0 && holderRows.length <= 10 && !holderCoverageIncomplete) {
      const shares = holderRows.map(x => asNumber(x?.percentage, 0, 100));
      const addresses = new Set(holderRows.map(x => x?.address));
      if (shares.every(x => x !== null) && addresses.size === shares.length
          && holderRows.every((x, i) => x?.rank === i + 1 && isMint(x.address))) {
        concentration = asNumber(shares.reduce((a, b) => a + b, 0), 0, 100);
      }
    }
    let reserve = null;
    let age = null;
    if (Array.isArray(pools.data)) {
      for (const pool of pools.data) {
        const includesMint = [pool?.relationships?.base_token?.data?.id, pool?.relationships?.quote_token?.data?.id].includes(expectedId);
        if (!includesMint) continue;
        const v = asNumber(pool.attributes?.reserve_in_usd, 0, 1e18);
        if (v === null || (reserve !== null && v <= reserve)) continue;
        reserve = v;
        const opened = stamp(pool.attributes.pool_created_at);
        age = opened === null ? null : asNumber((at - Date.parse(opened)) / 3_600_000, 0, 1e7);
      }
    }
    const p = asNumber(price.data?.attributes?.token_prices?.[mint], Number.MIN_VALUE, 1e18);
    const priceStamp = tradeStamp(price.data?.attributes?.last_trade_timestamp?.[mint]);
    const d = asNumber(infoAttrs?.decimals, 0, 18);
    const paired = (name, coinGeckoValue) => {
      const solanaValue = mintProof.values?.[name] ?? null;
      return {
        ...metric(solanaValue, mintProof.citation),
        corroboration: {
          ...metric(coinGeckoValue, info.citation),
          state: solanaValue === null || coinGeckoValue === null ? 'unavailable'
            : solanaValue === coinGeckoValue ? 'agrees' : 'conflict'
        }
      };
    };
    const normalized = {
      mintAuthority: paired('mintAuthority', authority(infoAttrs?.mint_authority)),
      freezeAuthority: paired('freezeAuthority', authority(infoAttrs?.freeze_authority)),
      decimals: paired('decimals', Number.isInteger(d) ? d : null),
      top10Pct: metric(concentration, { ...holders.citation, dataAsOf: holderStamp }),
      liquidityUsd: metric(reserve, pools.citation), poolHours: metric(age, pools.citation),
      priceUsd: metric(p, { ...price.citation, dataAsOf: priceStamp })
    };
    return {
      origin: 'live', mint, name: typeof infoAttrs?.name === 'string' ? infoAttrs.name.slice(0, 100) : mint,
      metrics: normalized,
      mintProofError: mintProof.error ?? null,
      holderCoverageIncomplete,
      missingParts: ['info', 'holders', 'pools', 'price', 'solanaRpc'].filter((_, i) => [info, holders, pools, price, mintProof][i].error)
    };
  }
  return research;
}
