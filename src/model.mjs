const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export class InputError extends Error {}
export const POLICY = Object.freeze({
  normal: Object.freeze({ minLiquidityUsd: 50_000, maxTop10Pct: 65, minPoolHours: 24, maxGapPct: 1.5 }),
  strict: Object.freeze({ minLiquidityUsd: 250_000, maxTop10Pct: 45, minPoolHours: 72, maxGapPct: 0.8 })
});
export const BOUNDS = Object.freeze({
  minLiquidityUsd: [0, 1e12], maxTop10Pct: [0, 100], minPoolHours: [0, 87600], maxGapPct: [0, 100]
});
const positiveInteger = /^[1-9][0-9]{0,19}$/;
const u64Max = (1n << 64n) - 1n;
const record = x => x && typeof x === 'object' && !Array.isArray(x);
export function isMint(s) {
  if (typeof s !== 'string' || s.length < 32 || s.length > 44) return false;
  let n = 0n;
  for (const ch of s) {
    const i = alphabet.indexOf(ch);
    if (i < 0) return false;
    n = n * 58n + BigInt(i);
  }
  let bytes = 0;
  while (n) { n >>= 8n; bytes++; }
  return bytes + (s.match(/^1+/)?.[0].length ?? 0) === 32;
}
export function readInput(tool, input) {
  if (!record(input)) throw new InputError('Send a JSON object.');
  const isSwap = tool === 'gate_swap';
  const allowed = new Set(['policy', 'thresholds', ...(isSwap ? ['mintIn', 'mintOut', 'amount', 'quote'] : ['mint'])]);
  for (const key of Object.keys(input)) if (!allowed.has(key)) throw new InputError('Unexpected field: ' + key);
  const policy = input.policy === undefined ? 'strict' : input.policy;
  if (typeof policy !== 'string' || !Object.hasOwn(POLICY, policy)) throw new InputError('Policy must be strict or normal.');
  const thresholds = { ...POLICY[policy] };
  if (input.thresholds !== undefined) {
    if (!record(input.thresholds)) throw new InputError('Thresholds must be a JSON object.');
    for (const [key, value] of Object.entries(input.thresholds)) {
      const bounds = Object.hasOwn(BOUNDS, key) ? BOUNDS[key] : null;
      if (!bounds || typeof value !== 'number' || !Number.isFinite(value) || value < bounds[0] || value > bounds[1]) {
        throw new InputError('Invalid threshold: ' + key);
      }
      thresholds[key] = value;
    }
  }
  if (!isSwap) {
    if (!isMint(input.mint)) throw new InputError('Enter a Solana mint encoded as 32 base58 bytes.');
    return { policy, thresholds, mint: input.mint };
  }
  if (!isMint(input.mintIn) || !isMint(input.mintOut) || input.mintIn === input.mintOut) {
    throw new InputError('Provide two distinct Solana mint addresses.');
  }
  const amountOk = x => typeof x === 'string' && positiveInteger.test(x) && BigInt(x) <= u64Max;
  if (!amountOk(input.amount)) throw new InputError('Amount must be a positive u64 string in raw token units.');
  let quote;
  if (input.quote !== undefined) {
    const q = input.quote;
    if (!record(q) || Object.keys(q).length !== 1 || !amountOk(q.outAmount)) {
      throw new InputError('Quote must contain only a positive u64 outAmount string in raw token units.');
    }
    quote = { outAmount: q.outAmount };
  }
  return { policy, thresholds, mintIn: input.mintIn, mintOut: input.mintOut, amount: input.amount, quote };
}
export const metrics = {
  mintAuthority: 'Mint authority enabled',
  freezeAuthority: 'Freeze authority enabled',
  decimals: 'Token decimals',
  liquidityUsd: 'Largest observed pool reserve (USD)',
  top10Pct: 'Top ten holder share (%)',
  poolHours: 'Largest observed pool age (hours)',
  priceUsd: 'Indicative USD price per token'
};
export const source = (provider, endpoint, retrievedAt, dataAsOf = null) => ({
  provider, endpoint, retrievedAt, ...(dataAsOf === null ? {} : { dataAsOf })
});
export const metric = (value, citation) => ({ value: value ?? null, citation });
export const SOURCE_MAX_AGE_MS = Object.freeze({ top10Pct: 24 * 60 * 60 * 1000, priceUsd: 10 * 60 * 1000 });
export const sourceIsFresh = (timestamp, at, maxAge) => {
  const t = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  return Number.isFinite(t) && at - t <= maxAge && t - at <= 60_000;
};
export function evaluate(tool, request, snapshots, at, context = {}) {
  const reasons = [];
  const note = (code, severity, message, evidence = []) => reasons.push({ code, severity, message, evidence });
  const level = request.policy === 'strict' ? 'block' : 'warn';
  const thresholds = request.thresholds;
  const unusableQuotes = new Set();
  for (const s of snapshots) {
    if (typeof s.error === 'string') {
      note('research_unavailable', 'block', s.error, [{ mint: s.mint }]);
      unusableQuotes.add(s.mint);
      continue;
    }
    const value = key => s.metrics[key]?.value ?? null;
    const proofFields = ['mintAuthority', 'freezeAuthority', 'decimals'];
    if (s.origin === 'live' && s.mintProofError) {
      note('solana_evidence_unavailable', 'block', 'A finalized Solana mint read did not return verified authority and decimals fields.',
        proofFields.map(metric => ({ mint: s.mint, metric })));
    }
    for (const key of Object.keys(metrics)) {
      if (value(key) === null && !(s.mintProofError && proofFields.includes(key)) && !(key === 'top10Pct' && s.holderCoverageIncomplete)) {
        note('evidence_missing', 'block', metrics[key] + ' unavailable.', [{ mint: s.mint, metric: key }]);
      }
    }
    if (s.origin === 'live') {
      for (const key of proofFields) {
        const corroboration = s.metrics[key]?.corroboration;
        if (!corroboration || corroboration.value === null) {
          note('coingecko_mint_evidence_missing', 'block', 'CoinGecko Token Info cannot corroborate: ' + metrics[key] + '.', [{ mint: s.mint, metric: key }]);
          if (key === 'decimals') unusableQuotes.add(s.mint);
        } else if (value(key) !== null && corroboration.value !== value(key)) {
          note('mint_evidence_conflict', 'block', 'Solana RPC and CoinGecko Token Info disagree: ' + metrics[key] + '.', [{ mint: s.mint, metric: key }]);
          if (key === 'decimals') unusableQuotes.add(s.mint);
        }
      }
      if (s.holderCoverageIncomplete) {
        note('holder_coverage_incomplete', 'block', 'The top-holder response is incomplete for this mint.', [{ mint: s.mint, metric: 'top10Pct' }]);
      }
      for (const [key, code, message] of [
        ['top10Pct', 'stale_holders', 'Holder data is older than 24 hours or lacks a trustworthy timestamp.'],
        ['priceUsd', 'stale_price', 'The latest observed trade is older than 10 minutes or lacks a trustworthy timestamp.']
      ]) {
        if (value(key) !== null && !sourceIsFresh(s.metrics[key]?.citation?.dataAsOf, at, SOURCE_MAX_AGE_MS[key])) {
          note(code, 'block', message, [{ mint: s.mint, metric: key }]);
          if (key === 'priceUsd') unusableQuotes.add(s.mint);
        }
      }
    }
    for (const [key, code, predicate, message] of [
      ['mintAuthority', 'mint_authority', v => v === true, 'Mint authority remains active.'],
      ['freezeAuthority', 'freeze_authority', v => v === true, 'Freeze authority remains active.'],
      ['liquidityUsd', 'thin_pool', v => v < thresholds.minLiquidityUsd, 'Largest observed pool reserve is below the policy floor.'],
      ['top10Pct', 'concentrated_holders', v => v > thresholds.maxTop10Pct, 'Top ten holder share exceeds the policy maximum.'],
      ['poolHours', 'young_pool', v => v < thresholds.minPoolHours, 'Largest observed pool is younger than the policy minimum.']
    ]) {
      if (value(key) !== null && predicate(value(key))) note(code, level, message, [{ mint: s.mint, metric: key }]);
    }
  }
  let quoteAssessment = null;
  if (tool === 'gate_swap') {
    const route = context.routeQuote ?? null;
    const routeOk = Boolean(route && !route.error && typeof route.outAmount === 'string');
    const callerSupplied = Boolean(request.quote);
    const proposed = callerSupplied ? request.quote.outAmount : routeOk ? route.outAmount : null;
    if (!proposed) {
      note('quote_missing', 'block', 'No output quote supplied and no independent route quote was available. A swap assessment needs both raw amounts.');
    } else {
      const [a, b] = snapshots;
      const xd = a.metrics.decimals?.value, yd = b.metrics.decimals?.value;
      const xp = a.metrics.priceUsd?.value, yp = b.metrics.priceUsd?.value;
      if (!unusableQuotes.has(a.mint) && !unusableQuotes.has(b.mint) && Number.isInteger(xd) && Number.isInteger(yd) && xp > 0 && yp > 0) {
        const inputUsd = Number(request.amount) / 10 ** xd * xp;
        const outputUsd = Number(proposed) / 10 ** yd * yp;
        const signedDifferencePct = (outputUsd / inputUsd - 1) * 100;
        const differencePct = Math.abs(signedDifferencePct);
        const expectedOut = inputUsd / yp * 10 ** yd;
        if (inputUsd > 0 && outputUsd > 0 && [inputUsd, outputUsd, differencePct, expectedOut].every(Number.isFinite)) {
          const prices = [
            { mint: a.mint, metric: 'priceUsd' }, { mint: b.mint, metric: 'priceUsd' },
            { mint: a.mint, metric: 'decimals' }, { mint: b.mint, metric: 'decimals' }
          ];
          const routeEvidence = [{ mint: b.mint, metric: 'jupiterRouteQuote' }];
          let routeCheck = { available: false, reason: route?.error ?? 'not_requested', citation: route?.citation ?? null };
          if (routeOk) {
            const routeOut = Number(route.outAmount);
            routeCheck = {
              available: true, provider: 'Jupiter Swap API', outAmountRaw: route.outAmount, minOutAmountRaw: route.minOutAmount ?? null,
              slippageBps: route.slippageBps ?? null, priceImpactPct: route.priceImpactPct ?? null, routeLabels: route.routeLabels ?? [],
              outputUsd: routeOut / 10 ** yd * yp,
              routeVsCoinGeckoPct: (routeOut / expectedOut - 1) * 100,
              proposedVsRoutePct: callerSupplied ? (Number(proposed) / routeOut - 1) * 100 : 0,
              citation: route.citation
            };
          }
          quoteAssessment = {
            inputUsd, outputUsd, differencePct, signedDifferencePct, inputAmountRaw: request.amount, outputAmountRaw: proposed,
            proposedBy: callerSupplied ? 'caller' : 'jupiter',
            quoteSource: callerSupplied
              ? (routeOk ? 'Caller-supplied; independently re-checked server-side against CoinGecko prices and a live Jupiter route quote.'
                : 'Caller-supplied; independently re-checked server-side against CoinGecko prices. No executable route quote was available.')
              : 'No caller quote; the server fetched a live Jupiter route quote and valued it against CoinGecko prices.',
            independentValuation: {
              provider: 'CoinGecko API', method: 'input amount × CoinGecko USD price ÷ output CoinGecko USD price, decimal-normalized',
              inputPriceUsd: xp, outputPriceUsd: yp, inputDecimals: xd, outputDecimals: yd,
              expectedOutRaw: BigInt(Math.floor(expectedOut)).toString(), expectedOutUsd: inputUsd,
              evidence: prices
            },
            routeCheck,
            policyMaxGapPct: thresholds.maxGapPct,
            evidence: prices
          };
          const pct = x => (Math.round(x * 10000) / 10000) + '%';
          if (differencePct > thresholds.maxGapPct + 1e-10) {
            note('execution_gap', level, 'Proposed output deviates ' + pct(signedDifferencePct) + ' from the independent CoinGecko valuation (policy max ' + pct(thresholds.maxGapPct) + ').', prices);
          }
          const severe = Math.max(5, thresholds.maxGapPct * 5);
          if (differencePct > severe) {
            note('quote_deviation_severe', 'block', 'Proposed output is more than ' + pct(severe) + ' away from live CoinGecko market value. Blocked under every policy.', prices);
          }
          if (routeOk && callerSupplied && Math.abs(routeCheck.proposedVsRoutePct) > thresholds.maxGapPct + 1e-10) {
            note('quote_route_mismatch', level, 'Caller quote differs ' + pct(routeCheck.proposedVsRoutePct) + ' from the live Jupiter route quote (policy max ' + pct(thresholds.maxGapPct) + ').', routeEvidence);
          }
          if (routeOk && routeCheck.priceImpactPct !== null && routeCheck.priceImpactPct > thresholds.maxGapPct + 1e-10) {
            note('route_price_impact', level, 'Live route price impact ' + pct(routeCheck.priceImpactPct) + ' exceeds the policy maximum.', routeEvidence);
          }
        }
      }
      if (!quoteAssessment) note('quote_unverifiable', 'block', 'Current evidence cannot price both sides of the proposed quote.');
      else if (snapshots.some(s => s.origin === 'live') && !routeOk) {
        note('quote_unverified', 'warn', 'The proposed output was checked against CoinGecko prices but not against an executable route quote.');
      }
    }
  }
  const decision = reasons.some(x => x.severity === 'block') ? 'block' : reasons.length ? 'warn' : 'allow';
  return { decision, reasons, quoteAssessment };
}
