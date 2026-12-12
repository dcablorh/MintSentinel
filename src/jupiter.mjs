import { isMint, source } from './model.mjs';

// Independent executable-route reference. Read-only quote request: no swap transaction is requested or built.
export const JUPITER_QUOTE_URL = 'https://lite-api.jup.ag/swap/v1/quote';
const rawAmount = v => typeof v === 'string' && /^[1-9][0-9]{0,24}$/.test(v);

export function createJupiterQuoter({ fetcher = fetch, now = Date.now, slippageBps = 50, endpoint = JUPITER_QUOTE_URL } = {}) {
  return async function quote({ mintIn, mintOut, amount }) {
    const params = new URLSearchParams({
      inputMint: mintIn, outputMint: mintOut, amount, slippageBps: String(slippageBps),
      swapMode: 'ExactIn', restrictIntermediateTokens: 'true'
    });
    const url = endpoint + '?' + params;
    const citation = () => source('Jupiter Swap API', url, new Date(now()).toISOString());
    if (!isMint(mintIn) || !isMint(mintOut) || !rawAmount(amount)) return { error: 'invalid_request', citation: citation() };
    try {
      const response = await fetcher(url, { redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
      if (!response.ok) return { error: 'http_' + response.status, citation: citation() };
      const body = await response.json();
      if (body?.inputMint !== mintIn || body?.outputMint !== mintOut || body?.inAmount !== amount || !rawAmount(body?.outAmount)) {
        return { error: 'unexpected_quote_shape', citation: citation() };
      }
      const impact = Number(body.priceImpactPct);
      const slot = Number(body.contextSlot);
      const labels = Array.isArray(body.routePlan)
        ? [...new Set(body.routePlan.map(step => step?.swapInfo?.label).filter(x => typeof x === 'string').map(x => x.slice(0, 40)))].slice(0, 6)
        : [];
      return {
        outAmount: body.outAmount,
        minOutAmount: rawAmount(body.otherAmountThreshold) ? body.otherAmountThreshold : null,
        slippageBps,
        // Jupiter reports price impact as a fraction (0.001 = 0.1%).
        priceImpactPct: Number.isFinite(impact) && impact >= 0 ? impact * 100 : null,
        routeLabels: labels,
        citation: { ...citation(), ...(Number.isSafeInteger(slot) && slot > 0 ? { slot } : {}) }
      };
    } catch {
      return { error: 'unavailable', citation: citation() };
    }
  };
}
