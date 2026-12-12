import { randomUUID } from 'node:crypto';
import { evaluate, InputError, metrics, readInput } from './model.mjs';
import { createLiveResearch, fixture } from './research.mjs';

export function renderMarkdown(r) {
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
    '# Mint Sentinel policy receipt', '', '**Decision: ' + r.decision.toUpperCase() + '**',
    '', '- ID: ' + r.id, '- Mode: ' + r.mode, '- Evaluated: ' + r.checkedAt, '- Policy: ' + r.request.policy,
    '- Execution authorized: no', '', r.notice, '',
    ...r.reasons.map(x => '- [' + x.severity.toUpperCase() + '] ' + x.message + ' ('
      + x.evidence.map(e => escape(e.mint + (e.metric ? ' / ' + e.metric : ''))).join(', ') + ')'),
    ''
  ];
  if (r.quoteAssessment) {
    lines.push(
      'Quote deviation: ' + r.quoteAssessment.differencePct.toFixed(4) + '% from indicative USD value.',
      'Indicative input USD: ' + r.quoteAssessment.inputUsd.toPrecision(8) + '; output USD: ' + r.quoteAssessment.outputUsd.toPrecision(8) + '.',
      'Inputs: ' + r.quoteAssessment.inputAmountRaw + ' / ' + r.quoteAssessment.outputAmountRaw + ' raw token units.',
      r.quoteAssessment.quoteSource, 'Calculated from the price and decimals figures cited below.', ''
    );
  }
  lines.push(
    '| Mint | Figure | Value | Source | Endpoint | Retrieved UTC | Source timestamp | Context slot | Method / commitment |', '|---|---|---|---|---|---|---|---|---|',
    ...rows, '', r.mode === 'live' ? 'Data by CoinGecko API (market data, where available). Mint fields independently read via Solana RPC when available.' : 'Live provider: CoinGecko API. This receipt is synthetic.'
  );
  return lines.join('\n') + '\n';
}

export function createService({ mode = 'fixture', research, key, now = Date.now, rpcUrl, baseUrl } = {}) {
  if (!['live', 'fixture'].includes(mode)) throw new Error('GATE_MODE must be fixture or live.');
  const lookup = research ?? (mode === 'live' ? createLiveResearch({ key, now, rpcUrl, baseUrl }) : fixture);
  const receipts = new Map();
  async function call(tool, input) {
    if (tool === 'get_receipt') {
      if (!input || typeof input.id !== 'string') throw new InputError('Receipt ID required.');
      const item = receipts.get(input.id);
      if (!item) throw new InputError('No such receipt in this process.');
      return { receipt: item, markdown: renderMarkdown(item) };
    }
    if (!['check_token', 'gate_swap'].includes(tool)) throw new InputError('Unknown tool.');
    const request = readInput(tool, input);
    const mints = tool === 'check_token' ? [request.mint] : [request.mintIn, request.mintOut];
    const snapshots = await Promise.all(mints.map(async mint => {
      try { return await lookup(mint); } catch {
        return { mint, origin: mode, error: 'Required market evidence unavailable.', metrics: {} };
      }
    }));
    const at = now();
    const result = evaluate(tool, request, snapshots, at);
    const receipt = {
      id: randomUUID(), checkedAt: new Date(at).toISOString(), mode, tool, request, ...result, snapshots, executionAuthorized: false,
      notice: mode === 'fixture'
        ? 'Synthetic demo. No market lookup, signature, transaction creation or funds movement.'
        : 'Read-only policy assessment, not a safety guarantee or permission to execute. No transactions are created.'
    };
    if (receipts.size >= 128) receipts.delete(receipts.keys().next().value);
    receipts.set(receipt.id, receipt);
    return receipt;
  }
  return { call, mode };
}
export const fromEnv = () => createService({
  mode: process.env.GATE_MODE || 'fixture',
  key: process.env.COINGECKO_API_KEY,
  rpcUrl: process.env.SOLANA_RPC_URL,
  baseUrl: process.env.COINGECKO_BASE_URL
});
