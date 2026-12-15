#!/usr/bin/env node
/**
 * Live fail-closed / CoinGecko smoke for Mint Sentinel.
 * Never fabricates allow/warn/block. Without COINGECKO_API_KEY, only credential
 * fail-closed blocks are asserted. With a key, runs allowlist cases and records
 * observed decisions (which may still be block if upstream evidence is incomplete).
 */
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import { createService } from '../src/service.mjs';
import { LIVE_ALLOWLIST, DEFAULT_COINGECKO_BASE_URL, resolveCoinGeckoBaseUrl } from '../src/research.mjs';

const key = process.env.COINGECKO_API_KEY || '';
const mode = 'live';
const baseUrl = resolveCoinGeckoBaseUrl(process.env.COINGECKO_BASE_URL || DEFAULT_COINGECKO_BASE_URL);
const rpcUrl = process.env.SOLANA_RPC_URL;
const outDir = process.env.SMOKE_LIVE_OUT || fileURLToPath(new URL('../artifacts/live-smoke', import.meta.url));
const startedAt = new Date().toISOString();

function summarize(receipt) {
  return {
    id: receipt.id,
    decision: receipt.decision,
    mode: receipt.mode,
    tool: receipt.tool,
    checkedAt: receipt.checkedAt,
    executionAuthorized: receipt.executionAuthorized,
    reasons: receipt.reasons.map(r => ({ code: r.code, severity: r.severity, message: r.message })),
    snapshots: receipt.snapshots.map(s => ({
      mint: s.mint,
      origin: s.origin,
      name: s.name ?? null,
      error: s.error ?? null,
      missingParts: s.missingParts ?? [],
      mintProofError: s.mintProofError ?? null,
      metrics: Object.fromEntries(Object.entries(s.metrics || {}).map(([k, v]) => [k, {
        value: v?.value ?? null,
        provider: v?.citation?.provider ?? null,
        endpoint: v?.citation?.endpoint ?? null,
        retrievedAt: v?.citation?.retrievedAt ?? null,
        dataAsOf: v?.citation?.dataAsOf ?? null,
        corroboration: v?.corroboration ? {
          value: v.corroboration.value ?? null,
          state: v.corroboration.state,
          endpoint: v.corroboration.citation?.endpoint ?? null
        } : null
      }]))
    }))
  };
}

const report = {
  startedAt,
  mode,
  coingeckoBaseUrl: baseUrl,
  hasCoinGeckoKey: Boolean(key),
  solanaRpcConfigured: Boolean(rpcUrl),
  allowlist: LIVE_ALLOWLIST,
  cases: [],
  verdictCoverage: { allow: null, warn: null, block: null },
  notes: []
};

const service = createService({ mode, key, rpcUrl, baseUrl });

async function runCase(label, input, { requireDecision } = {}) {
  const receipt = await service.call('check_token', input);
  const summary = { label, request: input, ...summarize(receipt) };
  report.cases.push(summary);
  if (requireDecision && receipt.decision !== requireDecision) {
    throw new Error(label + ' expected ' + requireDecision + ', got ' + receipt.decision);
  }
  if (receipt.decision === 'allow' && !report.verdictCoverage.allow) report.verdictCoverage.allow = label;
  if (receipt.decision === 'warn' && !report.verdictCoverage.warn) report.verdictCoverage.warn = label;
  if (receipt.decision === 'block' && !report.verdictCoverage.block) report.verdictCoverage.block = label;
  return receipt;
}

const probe = LIVE_ALLOWLIST[0];
if (!key) {
  report.notes.push(
    'COINGECKO_API_KEY is unset. Live market allow/warn cannot be proven. Asserting fail-closed block only.'
  );
  await runCase('no-key-fail-closed', { mint: probe.mint, policy: 'normal' }, { requireDecision: 'block' });
  const blocked = report.cases[0];
  if (!blocked.reasons.some(r => /credentials are not configured/i.test(r.message))) {
    throw new Error('Expected credential fail-closed reason.');
  }
  report.notes.push(
    'Live allow and market-based warn require a server-side Analyst/Pro COINGECKO_API_KEY bound as a Cloud Agent / environment secret.'
  );
  report.notes.push(
    'After the key is bound, re-run: GATE_MODE=live node --env-file=.env scripts/smoke-live.mjs'
  );
} else {
  report.notes.push('COINGECKO_API_KEY is present. Running allowlist checks; recording observed decisions only.');
  const usdc = LIVE_ALLOWLIST.find(x => x.symbol === 'USDC');
  const bonk = LIVE_ALLOWLIST.find(x => x.symbol === 'BONK');
  const jup = LIVE_ALLOWLIST.find(x => x.symbol === 'JUP');
  await runCase('usdc-strict-expect-block-or-incomplete', { mint: usdc.mint, policy: 'strict' });
  await runCase('usdc-normal-expect-warn-or-incomplete', { mint: usdc.mint, policy: 'normal' });
  await runCase('jup-normal-expect-allow-or-incomplete', { mint: jup.mint, policy: 'normal' });
  await runCase('bonk-normal-live-data-sensitive-allow-or-block', { mint: bonk.mint, policy: 'normal' });
  for (const [verdict, label] of Object.entries(report.verdictCoverage)) {
    if (!label) {
      report.notes.push(
        'Observed no live "' + verdict + '" in this run. Do not invent one; re-check allowlist thresholds, holder freshness, or upstream availability.'
      );
    }
  }
}

await mkdir(outDir, { recursive: true });
const stamp = startedAt.replace(/[:.]/g, '-');
const jsonPath = outDir + '/smoke-' + stamp + '.json';
await writeFile(jsonPath, JSON.stringify(report, null, 2) + '\n');
await writeFile(outDir + '/latest.json', JSON.stringify(report, null, 2) + '\n');

console.log(JSON.stringify({
  ok: true,
  hasCoinGeckoKey: report.hasCoinGeckoKey,
  verdictCoverage: report.verdictCoverage,
  caseCount: report.cases.length,
  written: jsonPath,
  notes: report.notes
}, null, 2));
