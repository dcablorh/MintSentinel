import { randomUUID } from 'node:crypto';
import { evaluate, InputError, metrics, readInput } from './model.mjs';
import { createLiveResearch, fixture } from './research.mjs';
import { createJupiterQuoter } from './jupiter.mjs';
import { createReceiptSigner, RECEIPT_ALG, resolveSigningSecret } from './receipt-token.mjs';

const fmt = (x, digits = 8) => typeof x === 'number' && Number.isFinite(x) ? x.toPrecision(digits) : 'Unavailable';
const signed = x => typeof x === 'number' && Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(4) + '%' : 'Unavailable';

export function renderMarkdown(r) {
  const live = r.mode === 'live';
  const valuation = live ? 'CoinGecko' : 'Synthetic';
  const escape = x => String(x).replace(/[|\n\r`\[\]<>]/g, ' ');
  const rows = [];
  for (const s of r.snapshots) {
    for (const [field, reading] of Object.entries(s.metrics)) {
      function add(label, { value, citation }) {
        rows.push('| ' + [s.mint, label, value ?? 'Unavailable', citation.provider, citation.endpoint,
          citation.retrievedAt, citation.dataAsOf ?? '—', citation.slot ?? '—',
          citation.method ? citation.method + ' / ' + citation.commitment : '—'].map(escape).join(' | ') + ' |');
      }
      add(metrics[field], reading);
      if (reading.corroboration) add(metrics[field] + ' (cross-check: ' + reading.corroboration.state + ')', reading.corroboration);
    }
  }
  const lines = [
    '# Gateprint policy receipt', '', '**Decision: ' + r.decision.toUpperCase() + '**',
    '', '- ID: ' + r.id, '- Mode: ' + r.mode, '- Evaluated: ' + r.checkedAt, '- Policy: ' + r.request.policy,
    '- Execution authorized: no', '- Signature: ' + RECEIPT_ALG + ' stateless token (verify at /v1/receipts/{token})', '', r.notice, '',
    ...r.reasons.map(x => '- [' + x.severity.toUpperCase() + '] ' + x.message + ' ('
      + x.evidence.map(e => escape(e.mint + (e.metric ? ' / ' + e.metric : ''))).join(', ') + ')'),
    ''
  ];
  const q = r.quoteAssessment;
  if (q) {
    const v = q.independentValuation;
    lines.push(
      '## Independent quote verification', '',
      '- Proposed by: ' + q.proposedBy + ' · ' + q.quoteSource,
      '- Raw amounts: ' + q.inputAmountRaw + ' in / ' + q.outputAmountRaw + ' proposed out.',
      '- ' + valuation + ' valuation: input ' + fmt(q.inputUsd) + ' USD; expected output ' + v.expectedOutRaw + ' raw units (' + v.method + ').',
      '- ' + valuation + ' prices: input ' + fmt(v.inputPriceUsd) + ' USD, output ' + fmt(v.outputPriceUsd) + ' USD; decimals ' + v.inputDecimals + ' / ' + v.outputDecimals + '.',
      '- Proposed output value: ' + fmt(q.outputUsd) + ' USD (' + signed(q.signedDifferencePct) + ' vs ' + valuation + ' valuation; policy max ' + q.policyMaxGapPct + '%).'
    );
    if (q.routeCheck?.available) {
      const rc = q.routeCheck;
      lines.push(
        '- ' + (live ? 'Jupiter route quote' : 'Synthetic route example') + ': ' + rc.outAmountRaw + ' raw out (' + signed(rc.routeVsCoinGeckoPct) + ' vs ' + valuation + '; price impact '
          + (rc.priceImpactPct === null ? 'Unavailable' : rc.priceImpactPct.toFixed(4) + '%') + '; route ' + (rc.routeLabels.join(' → ') || 'Unavailable') + ').',
        '- Proposed vs Jupiter route: ' + signed(rc.proposedVsRoutePct) + '. Source: ' + escape(rc.citation.endpoint) + ' at ' + rc.citation.retrievedAt + '.'
      );
    } else {
      lines.push(live ? '- Jupiter route quote: Unavailable (' + escape(q.routeCheck?.reason ?? 'not requested') + ').' : '- No live Jupiter route was requested for this synthetic example.');
    }
    lines.push('- Calculated from the price and decimals figures cited below.', '');
  }
  lines.push(
    '| Mint | Figure | Value | Source | Endpoint | Retrieved UTC | Source timestamp | Context slot | Method / commitment |', '|---|---|---|---|---|---|---|---|---|',
    ...rows, '', r.mode === 'live' ? 'Data by CoinGecko API (market data, where available). Mint fields independently read via Solana RPC when available.' : 'Live provider: CoinGecko API. This receipt is synthetic.'
  );
  return lines.join('\n') + '\n';
}

export function createService({ mode = 'fixture', research, key, now = Date.now, rpcUrl, baseUrl, quoter, signingSecret } = {}) {
  if (!['live', 'fixture'].includes(mode)) throw new Error('GATE_MODE must be fixture or live.');
  const lookup = research ?? (mode === 'live' ? createLiveResearch({ key, now, rpcUrl, baseUrl }) : fixture);
  // Only the real live stack reaches out to Jupiter by default; injected research (tests) stays offline unless a quoter is given.
  const routeQuote = quoter === undefined ? (mode === 'live' && !research ? createJupiterQuoter({ now }) : null) : quoter;
  const signer = createReceiptSigner(signingSecret ?? undefined);
  const receipts = new Map();
  const withToken = receipt => {
    const receiptToken = signer.sign(receipt);
    return { ...receipt, receiptToken, permalink: '/v1/receipts/' + receiptToken };
  };
  async function call(tool, input) {
    if (tool === 'get_receipt') {
      if (!input || (typeof input.id !== 'string' && typeof input.token !== 'string')) throw new InputError('Receipt token (or ID) required.');
      if (typeof input.token === 'string') {
        const receipt = signer.verify(input.token);
        if (!receipt) throw new InputError('Receipt signature is invalid or the token is malformed.');
        const full = { ...receipt, receiptToken: input.token, permalink: '/v1/receipts/' + input.token };
        return { receipt: full, markdown: renderMarkdown(full), verification: { valid: true, alg: RECEIPT_ALG, stateless: true } };
      }
      const item = receipts.get(input.id);
      if (!item) throw new InputError('No such receipt in this process. Use the signed receipt token (stateless) instead of the ID.');
      return { receipt: item, markdown: renderMarkdown(item), verification: { valid: true, alg: RECEIPT_ALG, stateless: false } };
    }
    if (!['check_token', 'gate_swap'].includes(tool)) throw new InputError('Unknown tool.');
    const request = readInput(tool, input);
    const mints = tool === 'check_token' ? [request.mint] : [request.mintIn, request.mintOut];
    const [snapshots, route] = await Promise.all([
      Promise.all(mints.map(async mint => {
        try { return await lookup(mint); } catch {
          return { mint, origin: mode, error: 'Required market evidence unavailable.', metrics: {} };
        }
      })),
      tool === 'gate_swap' && routeQuote
        ? routeQuote({ mintIn: request.mintIn, mintOut: request.mintOut, amount: request.amount }).catch(() => ({ error: 'unavailable', citation: null }))
        : null
    ]);
    const at = now();
    const result = evaluate(tool, request, snapshots, at, { routeQuote: route });
    const receipt = withToken({
      id: randomUUID(), checkedAt: new Date(at).toISOString(), mode, tool, request, ...result, snapshots, executionAuthorized: false,
      notice: mode === 'fixture'
        ? 'Synthetic demo. No market lookup, signature, transaction creation or funds movement.'
        : 'Read-only policy assessment, not a safety guarantee or permission to execute. No transactions are created.'
    });
    if (receipts.size >= 128) receipts.delete(receipts.keys().next().value);
    receipts.set(receipt.id, receipt);
    return receipt;
  }
  return { call, mode, verifyReceipt: token => signer.verify(token) };
}
export const fromEnv = ({ mode = process.env.GATE_MODE || 'live' } = {}) => createService({
  mode,
  key: process.env.COINGECKO_API_KEY,
  rpcUrl: process.env.SOLANA_RPC_URL,
  baseUrl: process.env.COINGECKO_BASE_URL,
  signingSecret: resolveSigningSecret(process.env).secret
});
